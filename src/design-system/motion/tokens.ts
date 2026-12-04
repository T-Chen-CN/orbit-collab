import type { Transition } from "motion/react";

/**
 * Orbit Motion Tokens — Single Source of Truth for all animation timings, easings, and springs.
 * Never hardcode magic durations or spring physics inside feature views.
 */

export const MOTION_DURATION = {
  instant: 0.1,
  fast: 0.15,
  normal: 0.22,
  slow: 0.32,
} as const;

export const MOTION_EASE = {
  standard: [0.2, 0, 0, 1] as const,
  enter: [0, 0, 0.2, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
};

export const MOTION_SPRING = {
  /** Crisp micro-interactions: Tab indicator, segmented thumb, quick toggles */
  snappy: {
    type: "spring",
    stiffness: 520,
    damping: 36,
    mass: 0.7,
  } satisfies Transition,

  /** Centered dialog / modal pop */
  modal: {
    type: "spring",
    stiffness: 420,
    damping: 32,
    mass: 0.85,
  } satisfies Transition,

  /** Side sheet / task detail drawer slide */
  drawer: {
    type: "spring",
    stiffness: 380,
    damping: 36,
    mass: 0.9,
  } satisfies Transition,

  /** Bottom toast pop-in and list reflow */
  toast: {
    type: "spring",
    stiffness: 440,
    damping: 32,
    mass: 0.8,
  } satisfies Transition,
} as const;

export const MOTION_TRANSITION = {
  fadeFast: {
    duration: MOTION_DURATION.fast,
    ease: MOTION_EASE.standard,
  } satisfies Transition,

  fadeNormal: {
    duration: MOTION_DURATION.normal,
    ease: MOTION_EASE.enter,
  } satisfies Transition,

  exitFast: {
    duration: MOTION_DURATION.fast,
    ease: MOTION_EASE.exit,
  } satisfies Transition,

  collapse: {
    duration: MOTION_DURATION.normal,
    ease: MOTION_EASE.standard,
  } satisfies Transition,
} as const;

export const MOTION_PRESETS_META = [
  {
    name: "snappy",
    kind: "Spring",
    spec: "stiffness 520 / damping 36 / mass 0.7",
    usage: "Tabs 滑块、SegmentedControl 切换、微交互",
  },
  {
    name: "modal",
    kind: "Spring",
    spec: "stiffness 420 / damping 32 / mass 0.85",
    usage: "Modal 与 ConfirmDialog 居中弹出/退场",
  },
  {
    name: "drawer",
    kind: "Spring",
    spec: "stiffness 380 / damping 36 / mass 0.9",
    usage: "右侧 TaskDetailDrawer 滑入/滑出",
  },
  {
    name: "toast",
    kind: "Spring",
    spec: "stiffness 440 / damping 32 / mass 0.8",
    usage: "ToastStack 弹入、退场与队列重排",
  },
  {
    name: "fadeNormal",
    kind: "Cubic Bezier",
    spec: "220ms · cubic-bezier(0, 0, 0.2, 1)",
    usage: "页面区块 FadeIn、卡片入场、折叠展开",
  },
] as const;
