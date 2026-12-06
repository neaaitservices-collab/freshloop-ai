import 'server-only';

import { createHash } from 'node:crypto';
import {
  manufacturingPayloadKey,
  type ManufacturingPayloadInput,
} from '@/lib/domains/manufacturing/manufacturingPayload';

export function manufacturingPayloadHash(input: ManufacturingPayloadInput): string {
  return createHash('sha256').update(manufacturingPayloadKey(input)).digest('hex');
}
