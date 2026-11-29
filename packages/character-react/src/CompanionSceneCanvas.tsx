import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  SceneRoom,
  emptyAvatarAssetLoadProgress,
  type AvatarAssetLoadProgress,
  type CharacterActionEvent,
  type CharacterActionSource,
  type LoadedGestureInfo,
  type SceneRoomOccupant,
  type SceneRoomOptions,
  type ToolResult,
  type Nexus3DTheme,
  type Nexus3DThemeName,
  type RendererStatusListener,
} from '@nexus/character-kit'
import { AvatarLoadProgressBars } from './AvatarLoadProgressBars.js'
import { ensureAvatarAssetCacheBridge } from './ensureAvatarAssetCacheBridge.js'
import type { ParticipantPresenceV1 } from './presence-types.js'

/** Single-occupant id used inside the companion scene room. */
export const COMPANION_SCENE_AVATAR_ID = 'companion'

/**
 * Host handle a companion scene exposes to the chat voice layout / tool pack.
 *
 * It is the single-avatar facade over {@link SceneRoom}: every method fans out to
 * the one occupant, so `VoiceAvatarCanvas`'s host contract and the character
 * tool pack (via `runToolCall`) both work without knowing the room is shared.
 */
export type CompanionSceneHost = {
  kind: 'scene'
  sceneRoom: SceneRoom
  occupantId: string
  runToolCall: (name: string, args?: Record<string, unknown>) => Promise<ToolResult>
  setMood: (mood: string, source?: CharacterActionSource, detail?: string) => boolean
  playGesture: (
    id: string,
    loop?: boolean,
    source?: CharacterActionSource,
    detail?: string,
    timeScale?: number,
    sceneTarget?: string,
  ) => void
  listLoadedGestures: () => LoadedGestureInfo[]
  listGestures: () => string[]
  onAction: (listener: (ev: CharacterActionEvent) => void) => () => void
  pausePresence: (reason?: string) => void
  resumePresence: () => void
  /**
   * Hard-reset this occupant to its idle rest pose (scene "Reset pose" action +
   * auto-recovery). Safe to call any time; halts any clip still holding weight.
   */
  resetPose: (reason?: string) => void
  /** OS-global cursor feed: push gaze NDC / route gaze through the external feed. */
  setPointerNdc: (x: number, y: number) => void
  setExternalPointerEnabled: (on: boolean) => void
  /** Head/neck gaze cone (degrees) for a cursor that tracks across the screen. */
  setGazeLimits: (limits: {
    headYawMaxDeg?: number
    headPitchMaxDeg?: number
    eyeYawMaxDeg?: number
    eyePitchMaxDeg?: number
  }) => void
  /** Solo click-ack (nod) control: enable + pick the gesture. */
  setClickAck: (opts: { enabled?: boolean; gesture?: string }) => void
  getClickAck: () => { enabled: boolean; clickGesture: string } | null
  /** Camera framing preset applied to this occupant (face / bust / full-body). */
  setCameraPreset?: (pose?: {
    distanceM?: number
    heightM?: number
    pitchRad?: number
    fovDeg?: number
  } | null) => void
  /**
   * Analog locomotion input for this occupant (`WASD` keys / a virtual stick).
   * `x`/`z` are strafe/forward in `[-1, 1]`, `yaw` is a turn rate in `[-1, 1]`,
   * and `jump` is a rising-edge pulse. Drives the same integrate path the agent's
   * `character_walk` tool uses, so keys and tools never fight.
   */
  setMoveInput: (input: { x?: number; z?: number; yaw?: number; jump?: boolean }) => void
  /** Analog speed (m/s) applied to `setMoveInput`; Shift selects the run gait. */
  setAnalogSpeed: (speed: number) => void
  /** Current ground pose (`x`/`y`/`z` + `facingRad`/`facingDeg`) for turn metadata. */
  getPoseFeedback: (nearbyRadiusM?: number) => Record<string, unknown> | null
  /** Id of the gesture clip currently driving the body (null when idle) — debug. */
  getGestureId?: () => string | null
  /** Read-only gaze snapshot (head vs eye aim, limits) for live debugging. */
  getGazeDebugState?: () => Record<string, unknown> | null
  /** Per-bone angle (deg) off rest, keyed by VRM bone name, for gesture audits. */
  getBonePoseDeg?: () => Record<string, number> | null
  speakWithLipSync: (stream: MediaStream, ctx?: AudioContext) => Promise<void>
  stopLipSync: () => void
  ensureLipSync: (ctx?: AudioContext) => Promise<unknown>
  playInlineTags: (
    text: string,
    opts?: { enabled?: boolean; source?: string; locomotionOnly?: boolean },
  ) => Promise<unknown>
}

export type CompanionSceneCanvasProps = {
  presence?: ParticipantPresenceV1 | null
  className?: string
  style?: CSSProperties
  roomOptions?: Omit<SceneRoomOptions, 'logger' | 'onPhoneVrStatus' | 'soloStage'>
  /** 3D stage theme (dark/light); follows the host palette. */
  theme?: Nexus3DThemeName | Nexus3DTheme
  onHostReady?: (host: CompanionSceneHost | null) => void
  /**
   * Optional WebGL renderer status feed (`ok` | `lost` | `restored` | `failed`).
   * Purely additive: when omitted, behaviour is unchanged.
   */
  onRendererStatus?: RendererStatusListener
}

function occupantFromPresence(
  presence: ParticipantPresenceV1 | null | undefined,
): SceneRoomOccupant {
  return {
    id: COMPANION_SCENE_AVATAR_ID,
    label: 'Companion',
    slotIndex: 0,
    vrmUrl: presence?.vrmUrl ?? null,
    validationStatus: presence?.vrmValidationStatus ?? 'verified',
    mood: presence?.defaultMood ?? 'neutral',
    statusColor: 0x6ab0ff,
    present: true,
  }
}

/**
 * Minimal walkable companion stage: a {@link SceneRoom} with one occupant, the
 * ground grid + soft room bounds, and orbit framing. Rendered in place of the
 * flat {@link CompanionCanvas} when locomotion should be visible
 * (`character_walk` / `character_approach` / `character_turn_to`).
 *
 * Nametags and status circles are suppressed (`soloStage`) so the companion does
 * not look like a meeting roster.
 */
export function CompanionSceneCanvas({
  presence,
  className,
  style,
  roomOptions,
  theme,
  onHostReady,
  onRendererStatus,
}: CompanionSceneCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const roomRef = useRef<SceneRoom | null>(null)
  const hostRef = useRef<CompanionSceneHost | null>(null)
  const onHostReadyRef = useRef(onHostReady)
  onHostReadyRef.current = onHostReady
  const onRendererStatusRef = useRef(onRendererStatus)
  onRendererStatusRef.current = onRendererStatus
  // Read the manifest once at room construction without re-creating the room on
  // every presence change (an occupant sync below handles avatar swaps).
  const presenceRef = useRef(presence)
  presenceRef.current = presence
  const [loadProgress, setLoadProgress] = useState<AvatarAssetLoadProgress>(
    emptyAvatarAssetLoadProgress(),
  )

  useEffect(() => {
    ensureAvatarAssetCacheBridge()
    const canvas = canvasRef.current
    if (!canvas) return
    const room = new SceneRoom(canvas, {
      orbitControls: true,
      pointerLook: true,
      theme,
      soloStage: true,
      gestureManifestUrl: presenceRef.current?.gestureManifestUrl,
      ...roomOptions,
    })
    roomRef.current = room
    const offProgress = room.onLoadProgress(setLoadProgress)
    const offRendererStatus = room.onRendererStatus((status) =>
      onRendererStatusRef.current?.(status),
    )
    const host = createCompanionSceneHost(room)
    hostRef.current = host
    onHostReadyRef.current?.(host)
    return () => {
      offProgress()
      offRendererStatus()
      onHostReadyRef.current?.(null)
      hostRef.current = null
      roomRef.current = null
      room.dispose()
      setLoadProgress(emptyAvatarAssetLoadProgress())
    }
    // The room is created once; presence changes sync occupants below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomOptions])

  // Switch the stage palette without rebuilding the room.
  useEffect(() => {
    roomRef.current?.setTheme(theme ?? 'dark')
  }, [theme])

  useEffect(() => {
    const room = roomRef.current
    if (!room) return
    void room.setOccupants([occupantFromPresence(presence)])
  }, [presence])

  const canvasStyle: CSSProperties = {
    width: '100%',
    height: '100%',
    display: 'block',
    ...style,
  }

  return (
    <div
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: 0,
        ...(style?.height === undefined ? {} : { height: style.height }),
      }}
    >
      <canvas
        ref={canvasRef}
        className={className}
        style={canvasStyle}
        aria-label="3D companion scene"
      />
      <AvatarLoadProgressBars progress={loadProgress} />
    </div>
  )
}

/**
 * Adapt a {@link SceneRoom} + its single occupant to the flat-host contract the
 * chat surface and tool pack expect. Pure fan-out; no Three.js here.
 */
export function createCompanionSceneHost(
  room: SceneRoom,
  occupantId = COMPANION_SCENE_AVATAR_ID,
): CompanionSceneHost {
  return {
    kind: 'scene',
    sceneRoom: room,
    occupantId,
    runToolCall: (name, args = {}) => room.runToolCall(occupantId, name, args),
    setMood: (mood, source = 'user', detail = 'config') =>
      room.setAvatarMood(occupantId, mood, source, detail),
    playGesture: (id, loop = false, source = 'user', detail = 'config') => {
      void room.playAvatarGesture(occupantId, id, { loop, source })
      room.getAvatar(occupantId)?.director.pushAction('gesture', id, source, detail)
    },
    listLoadedGestures: () => room.listLoadedAvatarGestures(occupantId),
    listGestures: () => room.listAvatarGestures(occupantId),
    onAction: (listener) => room.onAction(listener),
    setPointerNdc: (x, y) => room.setPointerNdc(x, y),
    setExternalPointerEnabled: (on) => room.setExternalPointerEnabled(on),
    setGazeLimits: (limits) => room.setGazeLimits(limits),
    setClickAck: (opts) => room.setClickAckOptions(opts),
    getClickAck: () => {
      const opts = room.getClickAckOptions()
      return opts ? { enabled: opts.enabled, clickGesture: opts.clickGesture } : null
    },
    setCameraPreset: (pose) => room.setCameraPreset(pose ?? null, occupantId),
    setMoveInput: (input) => {
      const handle = room.getAvatar(occupantId)
      if (!handle) return
      handle.controller.setMoveInput(input)
    },
    setAnalogSpeed: (speed) => {
      const handle = room.getAvatar(occupantId)
      if (!handle) return
      handle.controller.setAnalogSpeed(speed)
    },
    getPoseFeedback: (nearbyRadiusM) => {
      const handle = room.getAvatar(occupantId)
      if (!handle) return null
      return handle.controller.getPoseFeedback(nearbyRadiusM)
    },
    getGestureId: () => {
      const controller = room.getAvatar(occupantId)?.controller
      return controller?.getGestureId ? controller.getGestureId() : null
    },
    getGazeDebugState: () => {
      const handle = room.getAvatar(occupantId)
      if (!handle) return null
      return handle.controller.getGazeDebugState()
    },
    getBonePoseDeg: () => {
      const controller = room.getAvatar(occupantId)?.controller
      return controller?.getBonePoseDeg ? controller.getBonePoseDeg() : null
    },
    pausePresence: (reason = 'agent_status') => {
      room.getAvatar(occupantId)?.director.pausePresence(reason)
    },
    resumePresence: () => {
      room.getAvatar(occupantId)?.director.resumePresence()
    },
    resetPose: (reason = 'manual') => {
      const handle = room.getAvatar(occupantId)
      if (!handle) return
      handle.director.pausePresence('reset_pose')
      handle.controller.resetToIdlePose(reason)
      handle.director.resumePresence()
    },
    speakWithLipSync: (stream, ctx) => room.speakWithLipSync(occupantId, stream, ctx),
    stopLipSync: () => room.stopLipSync(occupantId),
    ensureLipSync: async (ctx) => {
      const controller = room.getAvatar(occupantId)?.controller
      if (!controller) return undefined
      return controller.ensureLipSync(ctx)
    },
    playInlineTags: (text, opts = {}) =>
      room.playInlineTags(occupantId, text, {
        enabled: opts.enabled,
        source: opts.source as CharacterActionSource | undefined,
        locomotionOnly: opts.locomotionOnly,
      }),
  }
}
