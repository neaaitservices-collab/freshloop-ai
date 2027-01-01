import type { CountSessionStatus, InventoryLocation } from '@prisma/client';

export const COUNT_LOCATIONS: InventoryLocation[] = [
  'Main_Storage',
  'Retail_Floor',
  'Kitchen_Prep',
  'Deli_Grab_N_Go',
];

export type CountSessionSummary = {
  id: string;
  storeId: string;
  scopeLocation: InventoryLocation | null;
  scopeDepartment: string | null;
  status: CountSessionStatus;
  startedBy: string;
  submittedBy: string | null;
  approvedBy: string | null;
  startedAt: string;
  submittedAt: string | null;
  approvedAt: string | null;
  lineCount: number;
  assignedStaffIds?: string[];
  assignedToMe?: boolean;
};

export type CountLineView = {
  id: string;
  sessionId: string;
  productId: string;
  productName: string;
  barcode: string | null;
  location: InventoryLocation;
  countedQty: number;
  unit: string;
  countedAt: string;
  countedBy: string;
  expectedQtyAtCount: number | null;
  unitCostAtCount: number;
  reasonCode: string | null;
  reasonNote: string | null;
  recountRequested: boolean;
  pendingVendorCredit: boolean;
  departmentCode?: string;
  departmentName?: string;
  departmentSortOrder?: number;
};

export type CountLineStaffView = Omit<CountLineView, 'expectedQtyAtCount'>;

/** Department-scoped count queue row (no stock/cost fields). */
export type CountQueueProduct = {
  id: string;
  name: string;
  barcode: string | null;
  defaultUnit: string;
};