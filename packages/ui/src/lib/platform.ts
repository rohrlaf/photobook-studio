/** Platform detection for key labels (macOS says "Option", others say "Alt"). */
export const IS_MAC =
  typeof navigator !== 'undefined' &&
  /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);

export const ALT_KEY_LABEL = IS_MAC ? 'Option' : 'Alt';
export const MOD_KEY_LABEL = IS_MAC ? '⌘' : 'Ctrl';
