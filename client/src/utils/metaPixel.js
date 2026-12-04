/**
 * Sends Meta's standard "Search" event when a search runs.
 *
 * No parameters are sent: the address, coordinates, and parcel or owner data
 * never leave the page. The pixel itself is installed in index.html and is
 * not loaded on /admin routes, so this is a no-op there.
 */
export function trackSearchEvent() {
  if (typeof window !== 'undefined' && typeof window.fbq === 'function') {
    window.fbq('track', 'Search');
  }
}
