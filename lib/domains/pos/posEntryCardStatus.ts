import { PosConnectionStatus } from '@prisma/client';

export function isSquarePosConnected(
  connection: { status: PosConnectionStatus } | null | undefined
): boolean {
  return connection?.status === PosConnectionStatus.CONNECTED;
}