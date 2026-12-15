import { useEffect, useState } from 'react';
import { ArrowRight, PackageMinus } from 'lucide-react';
import { lowStockItems, type InventoryItem } from '../lib/inventory';
import type { InventoryClient } from '../lib/inventory-api';
import { useT } from '../i18n/index.ts';
import '../low-stock.css';

const MAX_SHOWN = 5;

/**
 * Günüm: azalma eşiğinin altına düşen envanter parçaları. Ağ çağrısı yapmaz; çevrimdışı istemcide
 * yerel önbellekten okur (önizlemede bellek-içi listeden). Azalan parça yoksa hiçbir şey göstermez.
 */
export default function LowStockCard({
  client,
  initialItems,
  onOpenInventory,
}: {
  client: InventoryClient;
  initialItems?: InventoryItem[];
  onOpenInventory: () => void;
}) {
  const t = useT();
  const [items, setItems] = useState<InventoryItem[]>(initialItems ?? []);

  useEffect(() => {
    let alive = true;
    const read = () => {
      const pending = client.readCache ? client.readCache().then((snap) => snap.items) : client.list();
      void pending.then((next) => alive && setItems(next)).catch(() => {});
    };
    if (initialItems === undefined) read();
    const unsubscribe = client.subscribe?.(read);
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [client, initialItems]);

  const low = lowStockItems(items);
  if (low.length === 0) return null;
  return (
    <section className="card low-stock-card" data-testid="low-stock-card" aria-label={t('lowStock.title')}>
      <div className="low-stock-head">
        <span className="low-stock-icon" aria-hidden="true">
          <PackageMinus size={18} />
        </span>
        <div>
          <h2>{t('lowStock.title')}</h2>
          <p>{low.length === 1 ? t('lowStock.summaryOne') : t('lowStock.summary', { count: low.length })}</p>
        </div>
      </div>
      <ul className="low-stock-list">
        {low.slice(0, MAX_SHOWN).map((item) => (
          <li key={item.id} data-low-item={item.id}>
            <span className="low-stock-name">
              {item.name}
              {item.spec && <small>{item.spec}</small>}
            </span>
            <span className="low-stock-qty">{t('lowStock.qty', { qty: item.quantity, min: item.minQuantity ?? 0 })}</span>
          </li>
        ))}
      </ul>
      {low.length > MAX_SHOWN && <p className="low-stock-more">{t('lowStock.more', { count: low.length - MAX_SHOWN })}</p>}
      <button type="button" className="text-button" onClick={onOpenInventory}>
        {t('lowStock.open')} <ArrowRight size={15} aria-hidden="true" />
      </button>
    </section>
  );
}
