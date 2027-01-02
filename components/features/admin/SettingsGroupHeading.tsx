import { SETTINGS_GROUP_HEADING_CLASS } from '@/lib/domains/admin/settingsGroups';

export function SettingsGroupHeading({ label }: { label: string }) {
  return <h2 className={`mt-6 ${SETTINGS_GROUP_HEADING_CLASS}`}>{label}</h2>;
}
