import { useEffect, useRef } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { atomWithStorage, createJSONStorage } from 'jotai/utils';
import { Bookmark, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { safeLocalStringStorage } from '@/utils/jotaiSafeLocalStorage';
import { articlePath } from '@/features/articles/article-link';

type Item = { id: string; label: string };
type Kind = 'articles' | 'trends';

function savedList(kind: Kind) {
  const storage = createJSONStorage<Item[]>(() => safeLocalStringStorage);
  return atomWithStorage<Item[]>(`sh:saved:${kind}:v1`, [], {
    ...storage,
    getItem(key, fallback) {
      const rows = storage.getItem(key, fallback);
      return Array.isArray(rows) ? rows.filter((row) => (
        typeof row?.id === 'string' && typeof row.label === 'string'
      )) : fallback;
    },
  }, { getOnInit: true });
}

const lists = { articles: savedList('articles'), trends: savedList('trends') };

export const Save = ({ kind, id, label }: Item & { kind: Kind }) => {
  const [items, setItems] = useAtom(lists[kind]);
  const { t } = useTranslation('common');
  const saved = items.some((item) => item.id === id);
  const title = t(saved ? 'comic.remove' : 'comic.save', { name: label });
  return (
    <button
      type="button"
      className="ink-save"
      aria-label={title}
      title={title}
      aria-pressed={saved}
      onClick={() => setItems(saved
        ? items.filter((item) => item.id !== id)
        : [{ id, label }, ...items])}
    >
      <Bookmark size={18} fill={saved ? 'currentColor' : 'none'} aria-hidden="true" />
    </button>
  );
};

export const Saved = ({ kind, rail = false }: { kind: Kind; rail?: boolean }) => {
  const { t } = useTranslation('common');
  const items = useAtomValue(lists[kind]);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const panel = menu.current;
    if (!panel) return undefined;
    const dismiss = (event: Event) => {
      if (!panel.contains(event.target as Node)) panel.open = false;
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && panel.open) {
        panel.open = false;
        panel.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('focusin', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('focusin', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [rail]);
  const title = t(kind === 'articles' ? 'comic.reading' : 'comic.saved');
  const links = items.length ? (
    <ul className="ink-saved-list">
      {items.map(({ id, label }) => (
        <li key={id}>
          <Link to={kind === 'articles' ? articlePath(id) : `/trends/tokens/${encodeURIComponent(id)}`}>
            <bdi>{label}</bdi>
          </Link>
          <Save kind={kind} id={id} label={label} />
        </li>
      ))}
    </ul>
  ) : <p>{t(kind === 'articles' ? 'comic.saveArticle' : 'comic.saveTrend')}</p>;
  return rail ? (
    <section className="rail-card ink-saved" aria-label={title}>
      <h2>
        <Bookmark size={18} aria-hidden="true" />
        {title}
      </h2>
      {links}
    </section>
  ) : (
    <details ref={menu} className="ink-saved">
      <summary>
        <Bookmark size={16} aria-hidden="true" />
        <span className={kind === 'trends' ? 'ink-full-label' : ''}>{title}</span>
        {kind === 'trends' && <span className="ink-short-label">{t('comic.pins')}</span>}
        {items.length > 0 && <b>{items.length}</b>}
        <ChevronDown size={15} aria-hidden="true" />
      </summary>
      {links}
    </details>
  );
};
