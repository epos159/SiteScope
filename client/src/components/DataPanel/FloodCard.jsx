import React from 'react';
import CardRetryButton from './CardRetryButton';
import './DataPanel.css';

const PARTIAL_SUBTEXT =
  'Part of this lot is in a Special Flood Hazard Area (1% annual chance). '
  + 'Check the building footprint against the FEMA map.';

function getBanner(data) {
  const status = data.sfhaStatus ?? (data.sfha ? 'yes' : 'no');
  const zone = data.headlineZone || data.zone;

  switch (status) {
    case 'yes':
      return { className: 'sfha', headline: '⚠️ Special Flood Hazard Area', detail: data.description, zone };
    case 'partial':
      return { className: 'partial', headline: `⚠️ Partially in Zone ${zone}`, detail: PARTIAL_SUBTEXT, zone };
    case 'undetermined':
      return { className: 'partial', headline: '⚠️ Flood hazard not fully determined', detail: data.description, zone };
    default:
      return { className: 'no-sfha', headline: '✅ Outside Special Flood Hazard Area', detail: data.description, zone };
  }
}

function SfhaBadge({ status }) {
  if (status === 'yes') return <span className="badge badge-error">Yes</span>;
  if (status === 'partial') return <span className="badge badge-warning">Partial</span>;
  if (status === 'undetermined') return <span className="badge badge-warning">Undetermined</span>;
  return <span className="badge badge-success">No</span>;
}

function formatPercent(percent) {
  return percent < 1 ? '<1%' : `~${percent}%`;
}

export default function FloodCard({ data, isLoading, onRetry }) {
  const hasData = !isLoading && data && !data.error;
  const banner = hasData ? getBanner(data) : null;
  const status = data?.sfhaStatus ?? (data?.sfha ? 'yes' : 'no');
  const showZonesOnParcel = data?.allZones?.length > 1
    || (data?.allZones?.length === 1 && data.allZones[0] !== data.zone);

  return (
    <div className="data-card">
      <div className="data-card-header">
        <span className="data-card-icon">🌊</span>
        <h3 className="data-card-title">Flood Information</h3>
        {!isLoading && data?.error && onRetry && <CardRetryButton label="flood data" onRetry={onRetry} />}
      </div>
      <div className="data-card-body">
        {isLoading && (
          <div className="data-card-loading">
            <span className="data-card-spinner" />
            Loading FEMA data…
          </div>
        )}

        {!isLoading && data?.error && (
          <>
            <p className="data-card-unavailable">
              {data.message || 'Data not available for this location.'}
            </p>
            {data.femaMapLink && (
              <p className="data-card-source">
                <a href={data.femaMapLink} target="_blank" rel="noopener noreferrer">
                  Check FEMA map directly →
                </a>
              </p>
            )}
          </>
        )}

        {hasData && (
          <>
            <div className={`flood-zone-banner ${banner.className}`}>
              <div>
                <div className="flood-zone-code">Zone {banner.zone || '—'}</div>
              </div>
              <div className="flood-zone-desc">
                {banner.headline}
                <br />
                {banner.detail}
              </div>
            </div>

            <div className="field-row">
              <span className="field-label">Zone at parcel center</span>
              <span className="field-value">{data.zone || '—'}</span>
            </div>

            {showZonesOnParcel && (
              <div className="field-row">
                <span className="field-label">Zones on Parcel</span>
                <span className="field-value">{data.allZones.join(', ')}</span>
              </div>
            )}

            {data.zoneSubtype && (
              <div className="field-row">
                <span className="field-label">Zone Subtype</span>
                <span className="field-value">{data.zoneSubtype}</span>
              </div>
            )}

            <div className="field-row">
              <span className="field-label">SFHA</span>
              <span className="field-value">
                <SfhaBadge status={status} />
              </span>
            </div>

            {data.sfhaPercent != null && (status === 'yes' || status === 'partial') && (
              <div className="field-row">
                <span className="field-label">% of Lot in SFHA</span>
                <span className="field-value">{formatPercent(data.sfhaPercent)}</span>
              </div>
            )}

            {data.staticBfe && (
              <div className="field-row">
                <span className="field-label">Base Flood Elevation</span>
                <span className="field-value">
                  {data.staticBfe} {data.lenUnit || 'ft'}
                </span>
              </div>
            )}

            <div className="field-row">
              <span className="field-label">FIRM Panel</span>
              <span className="field-value">
                {data.firmPanel || <span className="field-value--muted">Not available</span>}
              </span>
            </div>

            {data.femaMapLink && (
              <div className="field-row">
                <span className="field-label">FEMA Map</span>
                <span className="field-value">
                  <a href={data.femaMapLink} target="_blank" rel="noopener noreferrer">
                    View Official Map →
                  </a>
                </span>
              </div>
            )}

            {data.source && (
              <p className="data-card-source">Source: {data.source}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
