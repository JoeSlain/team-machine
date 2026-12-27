import { IS_MOBILE } from '~/features/tm/platform'

// phones use the native borderless create sheet; macOS uses native AppKit controls inside the shared dialog.
export const MOBILE_CREATE_SHEET = IS_MOBILE
