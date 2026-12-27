import { useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n';
import { Button, Icon } from './ui';

const orbits = [
  { id: 'codex', icon: 'terminal-2', radius: .26, phase: 2.55, period: 16_000 },
  { id: 'upstream', icon: 'server', radius: .40, phase: -.92, period: 26_000 },
] as const;

const meteorDelays = [0, 165, 350];
const transitTimePerRadius = 3200;
const inboundDuration = orbits[0].radius * transitTimePerRadius;
const outboundDuration = orbits[1].radius * transitTimePerRadius;

function fraction(seed: number) {
  const value = Math.sin(seed) * 10_000;
  return value - Math.floor(value);
}

const stars = Array.from({ length: 146 }, (_, index) => ({
  left: fraction(index * 13.19 + 1) * 100 + '%',
  top: fraction(index * 57.63 + 2) * 100 + '%',
  opacity: .18 + fraction(index * 9.73 + 3) * .76,
}));

function translate(x: number, y: number) {
  return 'translate(' + x * 100 + '%, ' + y * 100 + '%)';
}

export function LoginVisual() {
  const scene = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);
  const [paused, setPaused] = useState(false);
  const motionLabel = t(paused ? 'resumeOrbit' : 'pauseOrbit');

  useLayoutEffect(() => {
    const stage = scene.current;
    if (!stage) return;
    const spokes = stage.querySelectorAll<HTMLElement>('.route-spoke');
    const movers = stage.querySelectorAll<HTMLElement>('.route-mover');
    const [inbound, outbound] = Array.from(spokes, spoke => spoke.querySelectorAll<HTMLElement>('.route-meteor'));

    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    const compact = matchMedia('(max-width: 800px)');
    let frame = 0;
    let previous: number | undefined;

    const draw = (time: number) => {
      for (const [index, { radius, phase, period }] of orbits.entries()) {
        const angle = phase + time / period * 2 * Math.PI;
        movers[index].style.transform = translate(radius * Math.cos(angle), radius * Math.sin(angle));
        spokes[index].style.transform = 'rotate(' + angle + 'rad)';
      }

      const cycleTime = (time + 330) % 3000;
      for (const [index, delay] of meteorDelays.entries()) {
        const transit = cycleTime - delay;
        const incoming = transit / inboundDuration;
        const outgoing = (transit - inboundDuration) / outboundDuration;
        // Each spoke starts at the gateway. Incoming meteors approach its origin.
        inbound[index].hidden = reducedMotion.matches || incoming < 0 || incoming >= 1;
        outbound[index].hidden = reducedMotion.matches || outgoing < 0 || outgoing >= 1;
        if (!inbound[index].hidden) inbound[index].style.transform = `translateX(${(1 - incoming) * 100}%)`;
        if (!outbound[index].hidden) outbound[index].style.transform = `translateX(${outgoing * 100}%)`;
      }
    };

    function tick(time: number) {
      if (previous !== undefined) elapsed.current += time - previous;
      previous = time;
      draw(elapsed.current);
      frame = requestAnimationFrame(tick);
    }

    function syncMotion() {
      cancelAnimationFrame(frame);
      previous = undefined;
      draw(reducedMotion.matches ? 0 : elapsed.current);
      if (!paused && !reducedMotion.matches && !compact.matches && !document.hidden) {
        frame = requestAnimationFrame(tick);
      }
    }

    syncMotion();
    reducedMotion.addEventListener('change', syncMotion);
    compact.addEventListener('change', syncMotion);
    document.addEventListener('visibilitychange', syncMotion);
    return () => {
      cancelAnimationFrame(frame);
      reducedMotion.removeEventListener('change', syncMotion);
      compact.removeEventListener('change', syncMotion);
      document.removeEventListener('visibilitychange', syncMotion);
    };
  }, [paused]);

  return <figure className="route-visual">
    <div className="route-stars" aria-hidden="true">
      {stars.map((style, index) => <i key={index} style={style} />)}
    </div>
    <div ref={scene} className="route-orbit" role="img" aria-label={t('routeDescription')} data-paused={paused || undefined}>
      {orbits.map(({ id, radius }) => <span key={id} className="route-track" style={{ width: radius * 200 + '%' }} />)}
      {orbits.map(({ id, radius }, index) => <span key={id} className="route-spoke"
        data-direction={index === 0 ? 'inbound' : 'outbound'} style={{ width: radius * 100 + '%' }}>
        <span className="route-meteor-window">
          {meteorDelays.map(delay => <span key={delay} className="route-meteor" hidden />)}
        </span>
      </span>)}
      {orbits.map(({ id, icon }) => <span key={id} className="route-mover" data-planet={id}>
        <span className="route-planet"><Icon name={icon} /></span>
      </span>)}
      <span className="route-core"><Icon name="layers" /></span>
    </div>
    <figcaption className="route-caption">
      <span>Codex</span><Icon name="chevron-down" />
      <strong>Agent Gateway</strong><Icon name="chevron-down" />
      <span>{t('routeDestination')}</span>
    </figcaption>
    <Button className="route-motion" variant="ghost" size="icon" title={motionLabel} aria-label={motionLabel}
      onClick={() => setPaused(value => !value)}>
      <Icon name={paused ? 'player-play' : 'player-pause'} />
    </Button>
  </figure>;
}
