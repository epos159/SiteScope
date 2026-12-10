import React, { useCallback, useEffect, useRef, useState } from 'react';
import SearchBar from '../components/SearchBar/SearchBar';
import { SUPPORTED_COUNTIES } from '../utils/county';
import { DISCLAIMER_SHORT } from '../constants/disclaimer';
import { DEMO_PLACE, SAMPLE_REPORT_URL } from '../utils/demo';
import * as api from '../services/api';
import './Landing.css';

const SUPPORT_EMAIL = 'support@poschventures.com';

const REPORT_SECTIONS = [
  {
    title: 'Parcel',
    body: 'Boundary, owner, parcel ID, and deeded acreage from the county’s GIS, with neighboring parcels drawn around it.',
  },
  {
    title: 'Flood zones',
    body: 'FEMA flood zones on and around the lot, and how much of it falls in a special flood hazard area.',
  },
  {
    title: 'Wetlands',
    body: 'National Wetlands Inventory features mapped on the parcel or nearby, by type.',
  },
  {
    title: 'Soils',
    body: 'USDA soil map units with drainage class and hydric rating.',
  },
  {
    title: 'Elevation',
    body: 'Contours, high and low points, and an estimated slope from USGS 3DEP elevation data.',
  },
  {
    title: 'Exports',
    body: 'PDF reports, CSV data, a PNG map, and a DXF for CAD in PA State Plane South.',
  },
];

const STEPS = [
  { title: 'Type an address', body: 'Start typing and pick the property from the suggestions.' },
  { title: 'Read the report', body: 'Parcel, flood, wetlands, soils, and elevation load together on one map.' },
  { title: 'Take it with you', body: 'Download a PDF for the file or a DXF to drop into your drawings.' },
];

const AUDIENCES = [
  'Contractors pricing site work',
  'Excavation and septic installers',
  'Surveyors and engineers scoping a job',
  'Builders and developers screening lots',
  'Real estate agents and buyers',
];

const FAQS = [
  {
    q: 'Where does the data come from?',
    a: 'Straight from the official sources: county parcel GIS, FEMA’s National Flood Hazard Layer, the U.S. Fish & Wildlife Service National Wetlands Inventory, USDA soil surveys, and USGS 3DEP elevation. Each report is pulled live when you search.',
  },
  {
    q: 'Is this a survey or a flood determination?',
    a: 'No. SiteScope is for early research — deciding whether a site needs a closer look, and what to ask about. Surveys, wetland delineations, and official flood determinations still come from licensed professionals and the agencies.',
  },
  {
    q: 'Which areas are covered?',
    a: `Parcels in ${SUPPORTED_COUNTIES.map(name => name.replace(/ County$/, ''))
      .join(', ')
      .replace(/, ([^,]*)$/, ', and $1')} counties, Pennsylvania. More counties are on the way.`,
  },
  {
    q: 'Do I need an account?',
    a: 'Not to try it. You get 5 free searches with the full on-screen report. Exports and unlimited searches come with a subscription.',
  },
  {
    q: 'Will the DXF line up with my drawings?',
    a: 'DXF files use Pennsylvania State Plane South (US feet), so they drop into CAD in real-world coordinates.',
  },
];

const DATA_SOURCES = [
  'FEMA flood maps',
  'USDA NRCS soil surveys',
  'U.S. Fish & Wildlife Service wetlands',
  'USGS elevation',
  'County GIS parcels',
];

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function DesktopVideo({ reduceMotion }) {
  const videoRef = useRef(null);
  const [isPaused, setIsPaused] = useState(reduceMotion);

  const togglePlayback = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  }, []);

  return (
    <div className="landing-browser">
      <div className="landing-browser-bar">
        <span className="landing-browser-dots" aria-hidden="true"><i /><i /><i /></span>
        <span className="landing-browser-url">sitescope.poschventures.com</span>
        <button type="button" className="landing-browser-toggle" onClick={togglePlayback}>
          {isPaused ? 'Play' : 'Pause'}
        </button>
      </div>
      <video
        ref={videoRef}
        className="landing-browser-video"
        src="/media/sitescope-desktop.mp4"
        poster="/media/sitescope-desktop-poster.jpg"
        width="1280"
        height="800"
        autoPlay={!reduceMotion}
        muted
        loop
        playsInline
        preload="metadata"
        onPlay={() => setIsPaused(false)}
        onPause={() => setIsPaused(true)}
        aria-label="SiteScope on a desktop: searching 100 Wildwood Way in Harrisburg, then turning on the flood zone and wetland layers and opening the export menu"
      />
    </div>
  );
}

function AdVideo({ reduceMotion }) {
  const videoRef = useRef(null);
  const [isMuted, setIsMuted] = useState(true);

  const toggleSound = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = !video.muted;
    if (!video.muted && video.paused) video.play().catch(() => {});
    setIsMuted(video.muted);
  }, []);

  return (
    <div className="landing-phone">
      <video
        ref={videoRef}
        className="landing-phone-video"
        src="/media/sitescope-ad.mp4"
        poster="/media/sitescope-ad-poster.jpg"
        autoPlay={!reduceMotion}
        controls={reduceMotion}
        muted
        loop
        playsInline
        preload="metadata"
        aria-label="30-second SiteScope overview video"
      />
      {!reduceMotion && (
        <button type="button" className="landing-phone-sound" onClick={toggleSound}>
          {isMuted ? 'Sound on' : 'Mute'}
        </button>
      )}
    </div>
  );
}

export default function Landing({ onOpenApp, preloadApp }) {
  const [reduceMotion] = useState(prefersReducedMotion);

  useEffect(() => {
    api.pingServer();
    preloadApp?.();
  }, [preloadApp]);

  const handleSearch = useCallback(
    (address, match) => onOpenApp({ type: 'search', address, match }),
    [onOpenApp]
  );
  const openDemo = useCallback(() => onOpenApp({ type: 'demo' }), [onOpenApp]);
  const openApp = useCallback(() => onOpenApp(null), [onOpenApp]);

  return (
    <div className="landing">
      <header className="landing-nav">
        <a href="/" className="landing-nav-brand" aria-label="SiteScope home">
          <img src="/sitescope_logo.png" alt="SiteScope — Pre-Construction Site Research" />
        </a>
        <a href="/app" className="landing-nav-cta" onClick={event => { event.preventDefault(); openApp(); }}>
          Open SiteScope
        </a>
      </header>

      <section className="landing-hero">
        <div className="landing-hero-copy">
          <h1>Know the site before you bid the job.</h1>
          <p className="landing-hero-lede">
            Parcel lines, flood zones, wetlands, soils, and elevation for any address — in one
            search, from the official public sources.
          </p>
          <div className="landing-search">
            <SearchBar onSearch={handleSearch} isLoading={false} />
          </div>
          <p className="landing-hero-note">5 free searches. No account needed.</p>
          <div className="landing-hero-actions">
            <button type="button" className="landing-btn landing-btn-light" onClick={openDemo}>
              See a demo report
            </button>
            <span className="landing-hero-demo-note">{DEMO_PLACE} — free, doesn’t use a search</span>
          </div>
        </div>
        <div className="landing-devices">
          <DesktopVideo reduceMotion={reduceMotion} />
          <AdVideo reduceMotion={reduceMotion} />
        </div>
      </section>

      <section className="landing-sources" aria-label="Data sources">
        <span className="landing-sources-label">Data straight from</span>
        <ul>
          {DATA_SOURCES.map(source => <li key={source}>{source}</li>)}
        </ul>
      </section>

      <section className="landing-section">
        <h2>What’s in every report</h2>
        <div className="landing-cards">
          {REPORT_SECTIONS.map(section => (
            <div key={section.title} className="landing-card">
              <h3>{section.title}</h3>
              <p>{section.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="landing-section landing-section-alt">
        <h2>How it works</h2>
        <ol className="landing-steps">
          {STEPS.map((step, index) => (
            <li key={step.title} className="landing-step">
              <span className="landing-step-num">{index + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
            </li>
          ))}
        </ol>
        <div className="landing-sample">
          <div>
            <h3>See what you get</h3>
            <p>A real report for {DEMO_PLACE}, exactly as SiteScope produces it.</p>
          </div>
          <div className="landing-sample-actions">
            <a className="landing-btn landing-btn-primary" href={SAMPLE_REPORT_URL} target="_blank" rel="noopener">
              Download sample PDF
            </a>
            <button type="button" className="landing-btn landing-btn-outline" onClick={openDemo}>
              Open the live demo
            </button>
          </div>
        </div>
      </section>

      <section className="landing-section">
        <div className="landing-two-col">
          <div>
            <h2>Built for the people who walk the site</h2>
            <ul className="landing-list">
              {AUDIENCES.map(audience => <li key={audience}>{audience}</li>)}
            </ul>
          </div>
          <div>
            <h2>Counties covered</h2>
            <p className="landing-muted">South-central Pennsylvania, with more on the way.</p>
            <div className="landing-counties">
              {SUPPORTED_COUNTIES.map(county => (
                <span key={county} className="landing-county">{county}</span>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="landing-section landing-section-alt">
        <h2>Pricing</h2>
        <div className="landing-plans">
          <div className="landing-plan">
            <h3>Free</h3>
            <p className="landing-plan-price">$0</p>
            <ul className="landing-list">
              <li>5 searches</li>
              <li>Full on-screen report and map</li>
              <li>No account needed</li>
            </ul>
            <button type="button" className="landing-btn landing-btn-outline" onClick={openApp}>
              Start searching
            </button>
          </div>
          <div className="landing-plan landing-plan-featured">
            <h3>SiteScope</h3>
            <p className="landing-plan-price">$30<span>/month</span></p>
            <ul className="landing-list">
              <li>Unlimited searches</li>
              <li>PDF, CSV, PNG, and DXF exports</li>
              <li>Cancel anytime</li>
            </ul>
            <button type="button" className="landing-btn landing-btn-primary" onClick={openApp}>
              Get started
            </button>
          </div>
        </div>
      </section>

      <section className="landing-section">
        <h2>Questions</h2>
        <div className="landing-faqs">
          {FAQS.map(faq => (
            <details key={faq.q} className="landing-faq">
              <summary>{faq.q}</summary>
              <p>{faq.a}</p>
            </details>
          ))}
        </div>
      </section>

      <footer className="landing-footer">
        <p>{DISCLAIMER_SHORT}</p>
        <p>
          <a href="/terms">Terms</a> · <a href="/privacy">Privacy</a> ·{' '}
          <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>
        </p>
        <p>SiteScope by Posch Ventures</p>
      </footer>
    </div>
  );
}
