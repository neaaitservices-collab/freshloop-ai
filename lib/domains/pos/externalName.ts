export function isReadableExternalName(
  name: string | null | undefined,
  externalItemId: string
): boolean {
  const trimmed = name?.trim();
  if (!trimmed) return false;
  return trimmed.toLowerCase() !== externalItemId.trim().toLowerCase();
}

export function pickExternalName(input: {
  incoming: string;
  existing: string | null | undefined;
  externalItemId: string;
}): string {
  if (isReadableExternalName(input.incoming, input.externalItemId)) {
    return input.incoming.trim();
  }
  if (isReadableExternalName(input.existing, input.externalItemId)) {
    return input.existing!.trim();
  }
  return input.incoming?.trim() || input.existing?.trim() || input.externalItemId;
}