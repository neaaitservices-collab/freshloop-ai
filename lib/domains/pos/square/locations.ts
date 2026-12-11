import { squareApiRequest } from '@/lib/domains/pos/square/http';

export type SquareApiRequestFn = typeof squareApiRequest;

export async function fetchSquareActiveLocationIds(
  accessToken: string,
  request: SquareApiRequestFn = squareApiRequest
): Promise<string[]> {
  const payload = await request<{
    locations?: { id?: string; status?: string }[];
  }>({
    method: 'GET',
    path: '/v2/locations',
    accessToken,
  });
  return (payload.locations ?? [])
    .filter((loc) => loc.status === 'ACTIVE' && loc.id)
    .map((loc) => loc.id!);
}