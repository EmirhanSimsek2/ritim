export type SettingsGroupId = 'appearance' | 'notifications' | 'connections' | 'data';

// A link that means one settings card asks for its group before it opens the Settings tab; otherwise the card
// would sit inside a closed group.
let requested: SettingsGroupId | null = null;

export function requestSettingsGroup(id: SettingsGroupId) {
  requested = id;
}

export const peekSettingsGroup = (): SettingsGroupId | null => requested;

export function clearSettingsGroup() {
  requested = null;
}
