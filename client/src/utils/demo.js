/** Saved report for the free demo: Wildwood Park, a Dauphin County public park. */
export const DEMO_SNAPSHOT_URL = '/demo/wildwood-park.json';
export const DEMO_PLACE = 'Wildwood Park, Harrisburg (Dauphin County)';
export const SAMPLE_REPORT_URL = '/demo/SiteScope-Sample-Report-Wildwood-Park.pdf';

export async function fetchDemoSnapshot() {
  const response = await fetch(DEMO_SNAPSHOT_URL);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function formatCapturedDate(iso) {
  return new Date(iso).toLocaleDateString('en-US', {
    year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/New_York',
  });
}
