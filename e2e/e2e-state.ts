import fs from 'node:fs';
import path from 'node:path';

export type E2eRunState = {
  stamp: string;
  staffId: string;
  email: string;
  password: string;
  supplierId: string;
  supplierName: string;
  draftId: string;
  lineName: string;
  invoiceNumber: string;
};

const STATE_PATH = path.join(process.cwd(), 'e2e', '.state.json');

export function writeE2eState(state: E2eRunState): void {
  fs.mkdirSync(path.dirname(STATE_PATH), { recursive: true });
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf8');
}

export function readE2eState(): E2eRunState {
  const raw = fs.readFileSync(STATE_PATH, 'utf8');
  return JSON.parse(raw) as E2eRunState;
}

export function clearE2eState(): void {
  try {
    fs.unlinkSync(STATE_PATH);
  } catch {
    /* already gone */
  }
}