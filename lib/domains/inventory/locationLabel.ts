/**
 * Display names for ledger locations. Enum and database values stay unchanged.
 * Kitchen prep is the production area. Deli grab-and-go keeps its own name.
 */
const LOCATION_LABELS: Record<string, string> = {
  External_Vendor: 'Vendor',
  Main_Storage: 'Storage',
  Retail_Floor: 'Sales floor',
  Kitchen_Prep: 'Production',
  Deli_Grab_N_Go: 'Deli Grab & Go',
  Customer_Out: 'Sold',
  Waste_Bin: 'Waste',
};

export function locationLabel(value: string): string {
  return LOCATION_LABELS[value] ?? value.replaceAll('_', ' ');
}
