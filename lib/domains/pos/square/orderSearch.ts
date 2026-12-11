export function buildSquareOrdersSearchBody(input: {
  locationIds: string[];
  since: string | undefined;
  until: string;
  cursor?: string;
}): Record<string, unknown> {
  return {
    location_ids: input.locationIds,
    query: {
      filter: {
        date_time_filter: {
          updated_at: {
            start_at: input.since,
            end_at: input.until,
          },
        },
        state_filter: { states: ['COMPLETED'] },
      },
      sort: { sort_field: 'UPDATED_AT', sort_order: 'ASC' },
    },
    cursor: input.cursor,
  };
}