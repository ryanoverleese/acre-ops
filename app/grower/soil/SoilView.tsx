'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import { edgeProbeIndex, type SoilGridModel, type SoilPageModel } from '@/lib/soil-temps';

function RainDrop({ quarter }: { quarter: number }) {
  return (
    <svg className={`soil-drop soil-q${quarter}`} viewBox="0 0 12 16" aria-hidden="true">
      <path fill="#4C93C9" d="M6 .8C6 .8 1.2 7 1.2 10.3a4.8 4.8 0 0 0 9.6 0C10.8 7 6 .8 6 .8z" />
    </svg>
  );
}

function DepthLabel({ depth }: { depth: number }) {
  return <>{depth}<span className="soil-unit">″</span></>;
}

function Swatch({ color }: { color: string | null }) {
  return <span className="soil-swatch" style={color ? { background: color } : undefined} aria-hidden="true" />;
}

function SoilGrid({ grid }: { grid: SoilGridModel }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const style = {
    '--n': grid.dayCount,
    '--rows': grid.rows.length,
  } as CSSProperties;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let frame = 0;
    let shown = '';
    const filled = (day: number, quarter: number) => grid.rows.some((row) => {
      const value = row.cells[day]?.blocks[quarter]?.value;
      return !!value && value !== '\u2013';
    });
    const apply = () => {
      const first = el.querySelector('.soil-row');
      const days = first ? [...first.querySelectorAll<HTMLElement>('.soil-bc')] : [];
      const sticky = el.querySelector('.soil-bh');
      if (!days.length || !sticky) return;
      const edgeX = sticky.getBoundingClientRect().left - 1;
      const day = edgeProbeIndex(
        days.map((cell) => {
          const rect = cell.getBoundingClientRect();
          return { left: rect.left, right: rect.right };
        }),
        edgeX,
      );
      if (day < 0) return;
      let quarter = 0;
      let mark: HTMLElement = days[day];
      // Moisture numbers follow the latest 6-hour block of the edge day that is
      // still visible. Empty later blocks (the rest of today) are skipped, so
      // fully right still shows the current readings.
      if (grid.quarters) {
        const quarters = [...days[day].querySelectorAll<HTMLElement>('.soil-qq')];
        const visible = quarters
          .map((cell, index) => ({ index, left: cell.getBoundingClientRect().left }))
          .filter((item) => item.left < edgeX + 1);
        const pool = (visible.length ? visible : quarters.map((_, index) => ({ index, left: 0 })));
        quarter = pool[pool.length - 1]?.index ?? 0;
        for (let n = pool.length - 1; n >= 0; n--) {
          if (filled(day, pool[n].index)) {
            quarter = pool[n].index;
            break;
          }
        }
        mark = quarters[quarter] ?? mark;
      }
      const key = `${day}:${quarter}`;
      if (key === shown) return;
      shown = key;
      const label = grid.headers[day]?.dateLabel;
      if (label) {
        const head = el.querySelector('.soil-bh');
        if (head) head.textContent = label;
      }
      const values = el.querySelectorAll('.soil-bv');
      grid.rows.forEach((row, rowIndex) => {
        const cell = values[rowIndex];
        const block = row.cells[day]?.blocks[quarter];
        if (cell && block) cell.textContent = block.value;
      });
      el.querySelectorAll('.is-mark').forEach((node) => node.classList.remove('is-mark'));
      mark.classList.add('is-mark');
    };
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(apply);
    };
    el.scrollLeft = el.scrollWidth;
    shown = '';
    apply();
    frame = requestAnimationFrame(apply);
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [grid]);

  return (
    <div className="soil-blocks">
      <div className="soil-scroll" ref={scrollRef}>
        <div
          className={`soil-grid${grid.quarters ? ' is-quarters' : ''}`}
          style={style}
          role="img"
          aria-label={grid.quarters ? 'Soil moisture by depth' : 'Soil temperature by depth'}
        >
          <div className="soil-bd" />
          {grid.headers.map((header, j) => (
            <div key={`h${j}`} className={[header.today ? 'soil-btl' : '', header.rains.length ? 'soil-rd' : ''].filter(Boolean).join(' ') || undefined}>
              {header.rains.map((q) => <RainDrop key={q} quarter={q} />)}
              {header.today ? <span>Today</span> : null}
            </div>
          ))}
          <div className="soil-bh">{grid.latestDate}</div>

          {grid.rows.map((row) => (
            <div key={row.depthIn} className="soil-row" style={{ display: 'contents' }}>
              <div className="soil-bd"><DepthLabel depth={row.depthIn} /></div>
              {row.cells.map((cell, j) => (
                grid.quarters ? (
                  <div key={j} className="soil-bc soil-bq">
                    {cell.blocks.map((block, q) => (
                      <span
                        key={q}
                        className={['soil-qq', block.today ? 'is-today' : '', block.mark ? 'is-mark' : ''].filter(Boolean).join(' ')}
                        style={block.color ? { background: block.color } : undefined}
                      />
                    ))}
                  </div>
                ) : (
                  <div
                    key={j}
                    className={['soil-bc', cell.blocks[0]?.today ? 'is-today' : '', cell.blocks[0]?.mark ? 'is-mark' : ''].filter(Boolean).join(' ')}
                    style={cell.blocks[0]?.color ? { background: cell.blocks[0].color } : undefined}
                  />
                )
              ))}
              <div className="soil-bv">{row.latest}</div>
            </div>
          ))}

          <div className="soil-bd" />
          {grid.axis.map((tick, j) => (
            <div key={`a${j}`} className={['soil-bx', tick.today ? 'is-today' : '', tick.start ? 'is-start' : ''].filter(Boolean).join(' ')}>
              {tick.day != null ? (
                <>
                  <i />
                  <span>{tick.day}{tick.month ? <b>{tick.month}</b> : null}</span>
                </>
              ) : null}
            </div>
          ))}
          <div className="soil-bv" />
        </div>
      </div>
      <div className="soil-key">
        <div className="soil-key-bar" style={{ background: grid.gradient }} />
        <ol>
          {grid.ticks.map((tick) => (
            <li key={tick.label} style={{ left: tick.left }}>{tick.label}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export default function SoilView({
  model,
  loadError,
}: {
  model: SoilPageModel | null;
  loadError: boolean;
}) {
  const signOut = async () => {
    await fetch('/api/grower-auth', { method: 'DELETE' });
    window.location.href = '/grower/login';
  };

  return (
    <div className="grower-shell soil-page">
      <header className="soil-head">
        <div className="soil-title-row">
          <h1 className="grower-title">Soil</h1>
          <button type="button" className="grower-signout" onClick={signOut}>Sign out</button>
        </div>
        {model ? (
          <p className="soil-sub">
            <span>{model.name}</span>
            <time dateTime={model.lastReadAt}>{model.when}</time>
          </p>
        ) : null}
      </header>

      {loadError ? (
        <p className="grower-banner-error">Could not load soil readings.</p>
      ) : null}
      {!loadError && !model ? (
        <p className="grower-empty">No soil readings.</p>
      ) : null}

      {model ? (
        <>
          <div className="soil-top">
            <section className="soil-card" aria-label="Right now">
              <h2>Right now</h2>
              <div className="soil-now">
                <p className="soil-now-kicker">Current</p>
                <p className="soil-now-value">{model.currentTemp}</p>
                <p className="soil-now-unit">2<span className="soil-unit">″</span> soil temp °F</p>
              </div>
              {model.today ? (
                <div className="soil-today">
                  <p className="soil-today-kicker">Today</p>
                  <div className="soil-today-row">
                    <div><span className="soil-stat-v">{model.today.high}</span><span className="soil-stat-l">High</span></div>
                    <div><span className="soil-stat-v">{model.today.average}</span><span className="soil-stat-l">Average</span></div>
                    <div><span className="soil-stat-v">{model.today.low}</span><span className="soil-stat-l">Low</span></div>
                  </div>
                </div>
              ) : null}
            </section>

            <section className="soil-card" aria-label="Each depth">
              <h2>Each depth</h2>
              <table className="soil-depths">
                <thead>
                  <tr><th>Depth</th><th>Temp</th><th>Moisture</th></tr>
                </thead>
                <tbody>
                  {model.depths.map((row) => (
                    <tr key={row.depthIn}>
                      <td><DepthLabel depth={row.depthIn} /></td>
                      <td><Swatch color={row.tempColor} />{row.temp}</td>
                      <td><Swatch color={row.waterColor} />{row.water}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </div>

          <div className="soil-grids">
            {model.temperature ? (
              <section className="soil-card" aria-label="Temperature by day">
                <h2>Temperature by day</h2>
                <SoilGrid grid={model.temperature} />
              </section>
            ) : null}
            {model.moisture ? (
              <section className="soil-card" aria-label="Soil Moisture">
                <h2>Soil Moisture</h2>
                <SoilGrid grid={model.moisture} />
              </section>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
