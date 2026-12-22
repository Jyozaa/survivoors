import React from 'react';
import {
  Award,
  Check,
  Compass,
  Crosshair,
  GitBranch,
  Leaf,
  RotateCcw,
  Sparkles,
  Users,
  X,
  Zap,
} from 'lucide-react';
import type { GameController } from '@/app/GameController';
import { useGameStore } from '@/app/gameStore';
import { VICTORY_POPULATION_TARGET, VICTORY_SUSTAIN_YEARS } from '@/civilization/civilization';
import { syncArchiveRecord } from '@/civilization/demographics';
import { ERA_DEFS, ERA_ORDER, evaluateTechStatus, TECH_BY_ID, TECH_GRAPH } from '@/civilization/technology';
import type { HistoricalPersonRecord, LifeStage, PopulationHistorySample, ResourceKind } from '@/core/types';

interface Props {
  controller: GameController | null;
}

const RESOURCE_LABELS: Array<{ key: ResourceKind; label: string }> = [
  { key: 'food', label: 'Food' },
  { key: 'wood', label: 'Wood' },
  { key: 'stone', label: 'Stone' },
  { key: 'clay', label: 'Clay' },
  { key: 'bricks', label: 'Bricks' },
  { key: 'ore', label: 'Ore' },
  { key: 'metal', label: 'Metal' },
  { key: 'fuel', label: 'Fuel' },
  { key: 'machinery', label: 'Machinery' },
  { key: 'electronics', label: 'Electronics' },
];

const STAGE_LABELS: Array<{ key: LifeStage; label: string }> = [
  { key: 'infant', label: 'Infants (0–3)' },
  { key: 'child', label: 'Children (4–11)' },
  { key: 'adolescent', label: 'Youth (12–17)' },
  { key: 'adult', label: 'Adults (18–57)' },
  { key: 'elder', label: 'Elders (58+)' },
];

function SparklineChart({ samples }: { samples: PopulationHistorySample[] }) {
  if (samples.length < 2) {
    return (
      <div style={{ fontSize: 11, color: 'var(--text-muted)', padding: '8px 0' }}>
        Historical chart records every 4 years as generations unfold.
      </div>
    );
  }
  const w = 296;
  const h = 74;
  const pad = 6;
  const maxPop = Math.max(20, ...samples.map((s) => s.population));

  const popPoints = samples
    .map((s, i) => {
      const x = pad + (i / (samples.length - 1)) * (w - pad * 2);
      const y = h - pad - (s.population / maxPop) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const ecoPoints = samples
    .map((s, i) => {
      const x = pad + (i / (samples.length - 1)) * (w - pad * 2);
      const y = h - pad - (Math.max(0, Math.min(100, s.ecologicalHealth)) / 100) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <div>
      <svg
        width="100%"
        viewBox={`0 0 ${w} ${h}`}
        style={{
          display: 'block',
          background: 'rgba(24, 29, 25, 0.65)',
          borderRadius: 8,
          border: '1px solid var(--border)',
        }}
      >
        <polyline
          fill="none"
          stroke="var(--accent-grass)"
          strokeWidth="1.5"
          strokeOpacity="0.7"
          points={ecoPoints}
        />
        <polyline
          fill="none"
          stroke="var(--accent-gold)"
          strokeWidth="2"
          points={popPoints}
        />
      </svg>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: 10,
          color: 'var(--text-muted)',
          marginTop: 4,
          fontFamily: 'var(--font-mono)',
        }}
      >
        <span>Yr {samples[0].year}</span>
        <span>
          <span style={{ color: 'var(--accent-gold)' }}>● Pop (max {maxPop})</span>{' '}
          <span style={{ color: 'var(--accent-grass)' }}>● Ecology</span>
        </span>
        <span>Yr {samples[samples.length - 1].year}</span>
      </div>
    </div>
  );
}

export const CivilizationPanels: React.FC<Props> = ({ controller }) => {
  const summary = useGameStore((s) => s.summary);
  const observationMode = useGameStore((s) => s.observationMode);
  const progressionOpen = useGameStore((s) => s.progressionOpen);
  const setProgressionOpen = useGameStore((s) => s.setProgressionOpen);
  const demographicsOpen = useGameStore((s) => s.demographicsOpen);
  const setDemographicsOpen = useGameStore((s) => s.setDemographicsOpen);
  const familyTreePersonId = useGameStore((s) => s.familyTreePersonId);
  const setFamilyTreePersonId = useGameStore((s) => s.setFamilyTreePersonId);
  const extinctionDismissed = useGameStore((s) => s.extinctionModalDismissed);
  const setExtinctionDismissed = useGameStore((s) => s.setExtinctionModalDismissed);
  const journal = useGameStore((s) => s.journal);

  if (!controller || !summary || observationMode) return null;

  const civ = controller.engine.civ;
  const curEraDef = ERA_DEFS[summary.era];
  const curEraIdx = ERA_ORDER.indexOf(summary.era);
  const nextEraId = curEraIdx >= 0 && curEraIdx < ERA_ORDER.length - 1 ? ERA_ORDER[curEraIdx + 1] : null;
  const nextEraDef = nextEraId ? ERA_DEFS[nextEraId] : null;

  // Lookup helper for Family Tree Modal
  const resolvePersonRecord = (id: string | null): HistoricalPersonRecord | null => {
    if (!id) return null;
    const live = civ.villagers.find((v) => v.id === id);
    if (live) syncArchiveRecord(civ.ancestryArchive, live);
    return civ.ancestryArchive.get(id) ?? null;
  };

  const focusedPerson = resolvePersonRecord(familyTreePersonId);

  return (
    <>
      {/* 1. Opening Narrative Card — The First Ten */}
      {summary.campaignState === 'intro' && (
        <div
          className="modal-backdrop hud-interactive"
          role="dialog"
          aria-modal="true"
          aria-labelledby="intro-campaign-title"
        >
          <div className="panel modal-card campaign-modal">
            <div className="era-eyebrow">Campaign • Era I — Year 1</div>
            <h1 id="intro-campaign-title" className="campaign-title">
              The First Ten
            </h1>
            <p className="campaign-prose">
              Ten souls awaken beneath a sleeping mountain. They possess little more than primitive
              tools, shelter, and the will to survive. Their descendants may build a civilization
              beyond imagination, or their story may end before it truly begins. Their future lies
              in your hands.
            </p>
            <div className="campaign-pill-row">
              <span className="status-pill">10 Founders (5M • 5F)</span>
              <span className="status-pill">7 Technological Eras</span>
              <span className="status-pill">Autonomous Generations</span>
            </div>
            <div className="campaign-actions">
              <button
                className="icon-btn"
                onClick={() => controller.startScenario('sandbox')}
                title="Switch to the 32-villager pre-built village sandbox"
              >
                Classic Sandbox (32)
              </button>
              <button
                className="primary-gold-btn"
                onClick={() => controller.dismissIntro()}
              >
                <Sparkles size={15} />
                <span>Begin History</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Era & Technology Progression Drawer */}
      {progressionOpen && (
        <aside className="panel drawer-right drawer-wide hud-interactive" aria-label="Civilization progression">
          <div className="drawer-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <GitBranch size={16} color="var(--accent-gold)" />
              <span className="drawer-title">Eras & Technology</span>
            </div>
            <button
              className="icon-btn"
              style={{ height: 30, minWidth: 30, padding: 0 }}
              onClick={() => setProgressionOpen(false)}
              aria-label="Close progression drawer"
            >
              <X size={16} />
            </button>
          </div>
          <div className="drawer-body">
            {/* Current Era Summary */}
            <div className="section-card">
              <div className="era-eyebrow">
                Era {curEraDef.roman} of VII • Year {summary.year}
              </div>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: 17, fontWeight: 600, marginBottom: 4 }}>
                {curEraDef.name}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                {curEraDef.summary}
              </div>

              {summary.activeResearchName && (
                <div style={{ marginTop: 10 }}>
                  <div className="inspector-kv" style={{ fontSize: 11 }}>
                    <span>Studying: {summary.activeResearchName}</span>
                    <strong>{Math.round(summary.activeResearchProgress * 100)}%</strong>
                  </div>
                  <div className="meter-track" style={{ height: 6, marginTop: 3 }}>
                    <div
                      className="meter-fill"
                      style={{
                        width: `${Math.round(summary.activeResearchProgress * 100)}%`,
                        background: 'var(--accent-gold)',
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Next Era Checklist OR Age of Tomorrow Victory Checklist */}
            {nextEraDef ? (
              <div className="section-card">
                <div className="section-heading">
                  Next: Era {nextEraDef.roman} — {nextEraDef.shortName}
                </div>
                <div className="req-list">
                  <div className={`req-item ${summary.populationAlive >= nextEraDef.minPopulation ? 'met' : ''}`}>
                    <Check size={13} />
                    <span>
                      Population {summary.populationAlive} / {nextEraDef.minPopulation}
                    </span>
                  </div>
                  {nextEraDef.requiredTechs.map((tid) => {
                    const t = TECH_BY_ID.get(tid);
                    const met = civ.discoveredTechs.has(tid);
                    return (
                      <div key={tid} className={`req-item ${met ? 'met' : ''}`}>
                        <Check size={13} />
                        <span>Discover {t?.name ?? tid}</span>
                      </div>
                    );
                  })}
                  {nextEraDef.requiredStructureAny && (
                    <div
                      className={`req-item ${
                        civ.structures.some(
                          (s) => nextEraDef.requiredStructureAny!.includes(s.kind) && s.state === 'intact'
                        )
                          ? 'met'
                          : ''
                      }`}
                    >
                      <Check size={13} />
                      <span>
                        Intact {nextEraDef.requiredStructureAny.map((k) => k.replace(/_/g, ' ')).join(' or ')}
                      </span>
                    </div>
                  )}
                  {nextEraDef.minPowerProduced !== undefined && (
                    <div
                      className={`req-item ${
                        summary.infrastructure.powerProduced >= nextEraDef.minPowerProduced ? 'met' : ''
                      }`}
                    >
                      <Check size={13} />
                      <span>
                        Power Output {summary.infrastructure.powerProduced} / {nextEraDef.minPowerProduced} MW
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="section-card">
                <div className="section-heading">
                  Endgame Goal: Flourishing Age of Tomorrow
                </div>
                <div className="req-list">
                  <div className={`req-item ${civ.discoveredTechs.has('planetary_harmony') ? 'met' : ''}`}>
                    <Check size={13} />
                    <span>Discover Planetary Harmony</span>
                  </div>
                  <div className={`req-item ${summary.populationAlive >= VICTORY_POPULATION_TARGET ? 'met' : ''}`}>
                    <Check size={13} />
                    <span>
                      Population {summary.populationAlive} / {VICTORY_POPULATION_TARGET}+ sheltered & fed
                    </span>
                  </div>
                  <div
                    className={`req-item ${
                      civ.structures.some((s) => s.kind === 'arcology' && s.state === 'intact' && s.powered) &&
                      civ.structures.some((s) => s.kind === 'vertical_farm' && s.state === 'intact' && s.powered) &&
                      civ.structures.some((s) => s.kind === 'solar_spire' && s.state === 'intact')
                        ? 'met'
                        : ''
                    }`}
                  >
                    <Check size={13} />
                    <span>Powered Arcology, Vertical Farm & Solar Spire</span>
                  </div>
                  <div
                    className={`req-item ${
                      summary.infrastructure.renewablePowerRatio >= 0.75 &&
                      summary.environment.ecologicalHealth >= 62
                        ? 'met'
                        : ''
                    }`}
                  >
                    <Check size={13} />
                    <span>
                      75%+ Clean Power ({Math.round(summary.infrastructure.renewablePowerRatio * 100)}%) & 62%+ Ecology ({Math.round(summary.environment.ecologicalHealth)}%)
                    </span>
                  </div>
                </div>
                <div style={{ marginTop: 8 }}>
                  <div className="inspector-kv" style={{ fontSize: 11 }}>
                    <span>Sustained Stability ({VICTORY_SUSTAIN_YEARS} yrs)</span>
                    <strong>{Math.round(summary.victoryHoldProgress * 100)}%</strong>
                  </div>
                  <div className="meter-track" style={{ height: 6, marginTop: 3 }}>
                    <div
                      className="meter-fill"
                      style={{ width: `${Math.round(summary.victoryHoldProgress * 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Knowledge Pools */}
            <div className="section-card">
              <div className="section-heading">Shared Knowledge Pools</div>
              <div className="stock-grid">
                <div className="stock-chip">
                  <span>Survival</span>
                  <strong>{Math.floor(civ.knowledge.survival)}</strong>
                </div>
                <div className="stock-chip">
                  <span>Agriculture</span>
                  <strong>{Math.floor(civ.knowledge.agriculture)}</strong>
                </div>
                <div className="stock-chip">
                  <span>Engineering</span>
                  <strong>{Math.floor(civ.knowledge.engineering)}</strong>
                </div>
                <div className="stock-chip">
                  <span>Science</span>
                  <strong>{Math.floor(civ.knowledge.science)}</strong>
                </div>
              </div>
            </div>

            {/* 7-Era Data-Driven Technology Graph */}
            {ERA_ORDER.map((eraId) => {
              const ed = ERA_DEFS[eraId];
              const techs = TECH_GRAPH.filter((t) => t.era === eraId);
              return (
                <div key={eraId} className="tech-era-group">
                  <div className="tech-era-header">
                    <span>
                      Era {ed.roman} • {ed.shortName}
                    </span>
                    <span>
                      {techs.filter((t) => civ.discoveredTechs.has(t.id)).length}/{techs.length}
                    </span>
                  </div>
                  {techs.map((tech) => {
                    const st = evaluateTechStatus(
                      tech,
                      civ.discoveredTechs,
                      civ.activeResearchId,
                      civ.structures
                    );
                    return (
                      <div key={tech.id} className={`tech-node status-${st}`}>
                        <div className="tech-node-top">
                          <span className="tech-node-name">{tech.name}</span>
                          <span className={`tech-badge badge-${st}`}>
                            {st === 'discovered'
                              ? 'Discovered'
                              : st === 'degraded'
                              ? 'Degraded'
                              : st === 'researching'
                              ? `Studying ${Math.round(summary.activeResearchProgress * 100)}%`
                              : st === 'discoverable'
                              ? `${tech.knowledgeCost} ${tech.domain.slice(0, 3)}`
                              : 'Locked'}
                          </span>
                        </div>
                        <div className="tech-node-desc">{tech.description}</div>
                        {tech.unlockedStructures.length > 0 && (
                          <div className="tech-node-unlocks">
                            Unlocks: {tech.unlockedStructures.map((u) => u.replace(/_/g, ' ')).join(', ')}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </aside>
      )}

      {/* 3. Society, Demographics, Economy & Sustainability Drawer */}
      {demographicsOpen && (
        <aside className="panel drawer-right drawer-wide hud-interactive" aria-label="Society and demographics">
          <div className="drawer-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={16} color="var(--accent-gold)" />
              <span className="drawer-title">Society & Ecology</span>
            </div>
            <button
              className="icon-btn"
              style={{ height: 30, minWidth: 30, padding: 0 }}
              onClick={() => setDemographicsOpen(false)}
              aria-label="Close society drawer"
            >
              <X size={16} />
            </button>
          </div>
          <div className="drawer-body">
            {/* Demographic Vitals */}
            <div className="section-card">
              <div className="section-heading">Generational Demographics</div>
              <div className="stock-grid">
                <div className="stock-chip">
                  <span>Living / Peak</span>
                  <strong>
                    {summary.populationAlive} / {summary.populationPeak}
                  </strong>
                </div>
                <div className="stock-chip">
                  <span>Households</span>
                  <strong>{summary.householdsCount}</strong>
                </div>
                <div className="stock-chip">
                  <span>Births / Deaths</span>
                  <strong>
                    {summary.birthsTotal} / {summary.deathsTotal}
                  </strong>
                </div>
                <div className="stock-chip">
                  <span>Generations</span>
                  <strong>Gen {summary.maxGeneration}</strong>
                </div>
              </div>

              <div style={{ marginTop: 10 }}>
                {STAGE_LABELS.map(({ key, label }) => {
                  const count = summary.ageDistribution[key] ?? 0;
                  const pct = summary.populationAlive > 0 ? Math.round((count / summary.populationAlive) * 100) : 0;
                  return (
                    <div key={key} className="meter-row" style={{ marginBottom: 5 }}>
                      <span className="meter-label" style={{ width: 96 }}>
                        {label}
                      </span>
                      <div className="meter-track">
                        <div className="meter-fill" style={{ width: `${pct}%` }} />
                      </div>
                      <span className="status-mono" style={{ width: 30, textAlign: 'right', fontSize: 11 }}>
                        {count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Historical Population & Ecology Sparkline */}
            <div className="section-card">
              <div className="section-heading">Historical Trajectory</div>
              <SparklineChart samples={civ.populationHistory} />
            </div>

            {/* Founding Lineage Shortcut */}
            <div className="section-card">
              <div className="section-heading">Founding Lineage</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {Array.from(civ.ancestryArchive.values())
                  .filter((a) => a.isFounder)
                  .slice(0, 10)
                  .map((f) => (
                    <button
                      key={f.id}
                      className="lineage-chip"
                      onClick={() => setFamilyTreePersonId(f.id)}
                      title={`Inspect family tree of Founder ${f.name}`}
                    >
                      <span>{f.name}</span>
                      <span style={{ opacity: 0.65 }}>{f.deathYear ? `†${f.deathYear}` : '●'}</span>
                    </button>
                  ))}
              </div>
            </div>

            {/* Physical Economy Reserves */}
            <div className="section-card">
              <div className="section-heading">Physical Storage Inventories</div>
              <div className="stock-grid">
                {RESOURCE_LABELS.map(({ key, label }) => (
                  <div key={key} className="stock-chip">
                    <span>{label}</span>
                    <strong>{Math.floor(summary.stocks[key])}</strong>
                  </div>
                ))}
              </div>
            </div>

            {/* Infrastructure & Energy Grid */}
            <div className="section-card">
              <div className="section-heading">
                <Zap size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                Civic Infrastructure
              </div>
              <div className="inspector-kv">
                <span>Electrical Grid</span>
                <strong
                  style={{
                    color:
                      summary.infrastructure.powerConsumed > summary.infrastructure.powerProduced
                        ? 'var(--accent-lava)'
                        : undefined,
                  }}
                >
                  {summary.infrastructure.powerProduced} / {summary.infrastructure.powerConsumed} MW (
                  {Math.round(summary.infrastructure.renewablePowerRatio * 100)}% clean)
                </strong>
              </div>
              <div className="inspector-kv">
                <span>Water & Sanitation</span>
                <strong>
                  {summary.infrastructure.waterCapacity} cap (need {summary.infrastructure.waterDemand})
                </strong>
              </div>
              <div className="inspector-kv">
                <span>Shelter Capacity</span>
                <strong>
                  {summary.shelterCapacity} beds ({summary.intactBuildings} buildings)
                </strong>
              </div>
              <div className="inspector-kv">
                <span>Healthcare / Education</span>
                <strong>
                  {summary.infrastructure.healthcareCapacity} med • {summary.infrastructure.educationCapacity} edu
                </strong>
              </div>
              <div className="inspector-kv">
                <span>Transport Multiplier</span>
                <strong>{summary.infrastructure.logisticsBonus.toFixed(2)}×</strong>
              </div>
            </div>

            {/* Ecological Sustainability */}
            <div className="section-card">
              <div className="section-heading">
                <Leaf size={13} style={{ verticalAlign: 'middle', marginRight: 5 }} />
                Planetary Balance
              </div>
              <div className="inspector-kv">
                <span>Ecological Health</span>
                <strong>{Math.round(summary.environment.ecologicalHealth)}%</strong>
              </div>
              <div className="inspector-kv">
                <span>Forest Cover</span>
                <strong>{Math.round(summary.environment.forestCover)}%</strong>
              </div>
              <div className="inspector-kv">
                <span>Soil Fertility / Water Quality</span>
                <strong>
                  {Math.round(summary.environment.soilFertility)}% • {Math.round(summary.environment.waterQuality)}%
                </strong>
              </div>
              <div className="inspector-kv">
                <span>Industrial Pollution</span>
                <strong style={{ color: summary.environment.pollution > 45 ? 'var(--accent-lava)' : undefined }}>
                  {Math.round(summary.environment.pollution)}%
                </strong>
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* 4. Interactive Multi-Generation Family Tree Modal */}
      {focusedPerson && (
        <div
          className="modal-backdrop hud-interactive"
          role="dialog"
          aria-modal="true"
          aria-labelledby="family-tree-title"
        >
          <div className="panel modal-card family-modal">
            <div className="drawer-header" style={{ padding: '0 0 12px', marginBottom: 12 }}>
              <div>
                <div className="era-eyebrow">
                  {focusedPerson.isFounder
                    ? 'Original Founder • Generation 0'
                    : `Generation ${focusedPerson.generation} Descendant`}
                </div>
                <h2 id="family-tree-title" className="drawer-title" style={{ margin: 0, fontSize: 19 }}>
                  {focusedPerson.name}
                </h2>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>
                  {focusedPerson.sex === 'female' ? 'Female' : 'Male'} • {focusedPerson.peakRole.replace(/_/g, ' ')} •{' '}
                  {focusedPerson.deathYear !== null
                    ? `Yr ${focusedPerson.birthYear} – Yr ${focusedPerson.deathYear} (${focusedPerson.deathCause ?? 'passed'})`
                    : `Born Yr ${focusedPerson.birthYear} • Living`}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {focusedPerson.deathYear === null && (
                  <button
                    className="icon-btn"
                    onClick={() => {
                      controller.selectCitizenById(focusedPerson.id);
                      setFamilyTreePersonId(null);
                    }}
                    title="Focus and inspect in 3D world"
                  >
                    <Crosshair size={14} />
                    <span>Locate</span>
                  </button>
                )}
                <button
                  className="icon-btn"
                  style={{ minWidth: 32, padding: 0 }}
                  onClick={() => setFamilyTreePersonId(null)}
                  aria-label="Close family tree"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Ancestral Founder Roots */}
            {!focusedPerson.isFounder && focusedPerson.founderIds.length > 0 && (
              <div style={{ marginBottom: 12 }}>
                <div className="tree-tier-label">Ancestral Founders (The First Ten)</div>
                <div className="tree-card-row">
                  {focusedPerson.founderIds.map((fid) => {
                    const rec = resolvePersonRecord(fid);
                    if (!rec) return null;
                    return (
                      <button
                        key={fid}
                        className="lineage-chip"
                        onClick={() => setFamilyTreePersonId(rec.id)}
                      >
                        <span>★ {rec.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Parents */}
            <div style={{ marginBottom: 12 }}>
              <div className="tree-tier-label">Parents</div>
              <div className="tree-card-row">
                {[resolvePersonRecord(focusedPerson.motherId), resolvePersonRecord(focusedPerson.fatherId)]
                  .filter((p): p is HistoricalPersonRecord => p !== null)
                  .map((parent) => (
                    <button
                      key={parent.id}
                      className="person-tree-card"
                      onClick={() => setFamilyTreePersonId(parent.id)}
                    >
                      <div className="person-card-name">{parent.name}</div>
                      <div className="person-card-meta">
                        {parent.sex === 'female' ? 'Mother' : 'Father'} •{' '}
                        {parent.deathYear !== null ? `†Yr ${parent.deathYear}` : 'Living'}
                      </div>
                    </button>
                  ))}
                {!focusedPerson.motherId && !focusedPerson.fatherId && (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Awakened in Year 1 among The First Ten.
                  </span>
                )}
              </div>
            </div>

            {/* Partner */}
            <div style={{ marginBottom: 12 }}>
              <div className="tree-tier-label">Household Partner</div>
              <div className="tree-card-row">
                {focusedPerson.partnerId && resolvePersonRecord(focusedPerson.partnerId) ? (
                  (() => {
                    const partner = resolvePersonRecord(focusedPerson.partnerId)!;
                    return (
                      <button
                        className="person-tree-card"
                        onClick={() => setFamilyTreePersonId(partner.id)}
                      >
                        <div className="person-card-name">{partner.name}</div>
                        <div className="person-card-meta">
                          Gen {partner.generation} •{' '}
                          {partner.deathYear !== null ? `†Yr ${partner.deathYear}` : 'Living'}
                        </div>
                      </button>
                    );
                  })()
                ) : (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>Unpaired</span>
                )}
              </div>
            </div>

            {/* Children */}
            <div style={{ marginBottom: 12 }}>
              <div className="tree-tier-label">Children ({focusedPerson.childIds.length})</div>
              <div className="tree-card-row">
                {focusedPerson.childIds.length === 0 ? (
                  <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>No recorded children</span>
                ) : (
                  focusedPerson.childIds.map((cid) => {
                    const child = resolvePersonRecord(cid);
                    if (!child) return null;
                    return (
                      <button
                        key={cid}
                        className="person-tree-card"
                        onClick={() => setFamilyTreePersonId(child.id)}
                      >
                        <div className="person-card-name">{child.name}</div>
                        <div className="person-card-meta">
                          Born Yr {child.birthYear} •{' '}
                          {child.deathYear !== null ? `†Yr ${child.deathYear}` : `${child.peakRole.replace(/_/g, ' ')}`}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Notable Life Events */}
            {focusedPerson.notableEvents.length > 0 && (
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <div className="tree-tier-label">Life Chronicle</div>
                {focusedPerson.notableEvents.slice(0, 5).map((ev, idx) => (
                  <div key={idx} style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.45 }}>
                    • {ev}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* 5. Ceremonial Victory Presentation — The Age of Tomorrow */}
      {summary.campaignState === 'victory' && (
        <div
          className="modal-backdrop hud-interactive"
          role="dialog"
          aria-modal="true"
          aria-labelledby="victory-title"
        >
          <div className="panel modal-card campaign-modal">
            <div className="era-eyebrow" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Award size={14} />
              <span>Era VII • Year {summary.year} {civ.devAssisted ? '• [DEV Scenario]' : ''}</span>
            </div>
            <h1 id="victory-title" className="campaign-title">
              The Age of Tomorrow
            </h1>
            <p className="campaign-prose">
              From ten founders gathered around a lone campfire, humanity has endured storms,
              hardship, and the sleeping mountain to build a luminous, renewable civilization in
              harmony with its world.
            </p>
            <div className="stock-grid" style={{ marginBottom: 14 }}>
              <div className="stock-chip">
                <span>Elapsed History</span>
                <strong>{summary.year} Years</strong>
              </div>
              <div className="stock-chip">
                <span>Living Citizens</span>
                <strong>{summary.populationAlive} (Peak {summary.populationPeak})</strong>
              </div>
              <div className="stock-chip">
                <span>Generations</span>
                <strong>
                  {summary.maxGeneration} {summary.maxGeneration === 1 ? 'Generation' : 'Generations'}
                </strong>
              </div>
              <div className="stock-chip">
                <span>Discoveries</span>
                <strong>
                  {summary.discoveredTechCount} / {summary.totalTechCount}
                </strong>
              </div>
              <div className="stock-chip">
                <span>Clean Energy</span>
                <strong>{Math.round(summary.infrastructure.renewablePowerRatio * 100)}% Renewable</strong>
              </div>
              <div className="stock-chip">
                <span>Ecological Health</span>
                <strong>{Math.round(summary.environment.ecologicalHealth)}%</strong>
              </div>
            </div>

            {journal.length > 0 && (
              <div className="section-card" style={{ marginBottom: 14, maxHeight: 110, overflowY: 'auto' }}>
                <div className="section-heading">Chronicle Highlights</div>
                {journal.slice(0, 4).map((e) => (
                  <div key={e.id} style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 3 }}>
                    <strong style={{ color: 'var(--accent-gold)', fontFamily: 'var(--font-mono)' }}>
                      Yr {e.year}:
                    </strong>{' '}
                    {e.title}
                  </div>
                ))}
              </div>
            )}

            <div className="campaign-actions">
              <button
                className="icon-btn"
                onClick={() => controller.startScenario('campaign', (controller.engine.seed + 137) >>> 0)}
              >
                <RotateCcw size={14} />
                <span>New World Seed</span>
              </button>
              <button
                className="primary-gold-btn"
                onClick={() => controller.continuePostVictory()}
              >
                <Sparkles size={15} />
                <span>Continue in Post-Victory Sandbox</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Honest Extinction Presentation */}
      {summary.campaignState === 'extinction' && !extinctionDismissed && (
        <div
          className="modal-backdrop hud-interactive"
          role="dialog"
          aria-modal="true"
          aria-labelledby="extinction-title"
        >
          <div className="panel modal-card campaign-modal">
            <div className="era-eyebrow" style={{ color: 'var(--accent-lava)' }}>
              Humanity Extinct • Year {summary.year}
            </div>
            <h1 id="extinction-title" className="campaign-title">
              The Valley Fell Quiet
            </h1>
            <p className="campaign-prose">
              The last human voice beneath Sleeping Mountain has faded. Wind, river water, and
              weathered ruins remain as silent witnesses to all that their generations built.
            </p>
            <div className="stock-grid" style={{ marginBottom: 14 }}>
              <div className="stock-chip">
                <span>Years Endured</span>
                <strong>{summary.year} Years</strong>
              </div>
              <div className="stock-chip">
                <span>Highest Era</span>
                <strong>{summary.eraName}</strong>
              </div>
              <div className="stock-chip">
                <span>Peak Population</span>
                <strong>{summary.populationPeak}</strong>
              </div>
              <div className="stock-chip">
                <span>Generations Born</span>
                <strong>{summary.birthsTotal} births (Gen {summary.maxGeneration})</strong>
              </div>
            </div>
            <div className="campaign-actions">
              <button
                className="icon-btn"
                onClick={() => setExtinctionDismissed(true)}
              >
                <Compass size={14} />
                <span>Observe Abandoned World</span>
              </button>
              <button
                className="primary-gold-btn"
                onClick={() => controller.startScenario('campaign')}
              >
                <RotateCcw size={14} />
                <span>Begin Anew: The First Ten</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
