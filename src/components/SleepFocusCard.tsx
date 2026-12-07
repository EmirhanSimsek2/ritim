import { BedDouble } from 'lucide-react';
import { sleepFocusInsight } from '../lib/insights';
import { decimal } from '../lib/display';
import type { TrackerState } from '../lib/model';
import { INTL_LOCALES, useLocale, useT } from '../i18n/index.ts';
import '../sleep.css';

// Odak farkı bundan küçükse "belirgin fark yok" denir (1–5 ölçeğinde).
const MEANINGFUL_GAP = 0.3;

/** Haftalık bakış: son 4 haftada iyi uyunan ve az uyunan günlerdeki ortalama odak puanı. */
export default function SleepFocusCard({ state, endDate }: { state: TrackerState; endDate: string }) {
  const t = useT();
  const { locale } = useLocale();
  const intl = INTL_LOCALES[locale];
  const insight = sleepFocusInsight(state, endDate);
  if (!insight) return null;
  const format = new Intl.NumberFormat(intl, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const rested = format.format(insight.rested.focus);
  const short = format.format(insight.short.focus);
  const hours = decimal(insight.threshold, intl);
  const gap = insight.rested.focus - insight.short.focus;
  const message =
    gap >= MEANINGFUL_GAP
      ? t('insight.sleepBetter', { hours, rested, short })
      : gap <= -MEANINGFUL_GAP
        ? t('insight.sleepWorse', { hours, rested, short })
        : t('insight.sleepSame', { hours, rested, short });
  return (
    <section className="card sleep-focus-card" data-testid="sleep-focus-card">
      <div className="card-heading">
        <div>
          <h2>{t('insight.sleepTitle')}</h2>
          <p>
            {t('insight.sleepBasis', {
              weeks: Math.round(insight.windowDays / 7),
              rested: insight.rested.days,
              short: insight.short.days,
            })}
          </p>
        </div>
        <BedDouble size={18} aria-hidden="true" />
      </div>
      <p className="sleep-focus-message">{message}</p>
    </section>
  );
}
