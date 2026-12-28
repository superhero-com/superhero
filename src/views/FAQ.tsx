import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';
import {
  ArrowRight, Plus, Search, X,
} from 'lucide-react';
import { Story } from '@/features/discovery/Story';
import { useExperimentalDex } from '@/hooks/useExperimentalDex';
import topics from '@/features/discovery/faqTopics.json';

const FAQ = () => {
  const { t } = useTranslation('discovery');
  const { t: faq } = useTranslation('faq');
  const [enabled] = useExperimentalDex();
  const [filter, setFilter] = useState('all');
  const [text, setText] = useState('');
  const { hash } = useLocation();
  const query = text.trim().toLocaleLowerCase();
  const rows = Object.entries(topics).flatMap(([group, items]) => items
    .filter(({ key }) => key !== 'Pool' || enabled)
    .map(({
      key, id, path, count, label,
    }) => ({
      label,
      id,
      group,
      path,
      title: faq(`q${key}Title`),
      body: count ? Array.from({ length: count }, (_, i) => faq(`q${key}Li${i + 1}`)) : [faq(`q${key}Answer`)],
    })));
  const matches = rows.filter(({ group, title, body }) => (filter === 'all' || group === filter)
    && [title, ...body].join(' ').toLocaleLowerCase().includes(query));
  useEffect(() => {
    if (!hash) return;
    const current = document.getElementById(hash.slice(1));
    if (current instanceof HTMLDetailsElement) {
      current.open = true;
      current.scrollIntoView?.({ block: 'center' });
    }
  }, [hash]);
  return (
    <div className="story-page question-page">
      <Story title={t('answers')} section={`Superhero · ${t('faq')}`} intro={t('helpIntro')} />
      <div className="story-input">
        <Search aria-hidden />
        <input type="search" aria-label={t('searchHelp')} placeholder={t('searchHelp')} value={text} onChange={(e) => { setText(e.target.value); setFilter('all'); }} />
        {text && <button type="button" aria-label={t('reset')} onClick={() => setText('')}><X /></button>}
      </div>
      <div className="story-tabs">
        {['all', ...Object.keys(topics)].map((key) => (
          <button type="button" key={key} aria-pressed={key === filter} onClick={() => setFilter(key)}>{t(key)}</button>
        ))}
      </div>
      <section className="question-list" aria-label={t('faq')}>
        {!matches.length && <p role="status">{t('noAnswer')}</p>}
        {matches.map(({
          id, title, path, body, label,
        }) => (
          <details key={id} id={id}>
            <summary>
              {title}
              <Plus size={19} aria-hidden />
            </summary>
            {body.map((line, index) => (
              <p key={line}>
                {body.length > 1 && (
                <strong>
                  {index + 1}
                  .
                  {' '}
                </strong>
                )}
                {line}
              </p>
            ))}
            {path && (
            <Link to={path}>
              {t(label)}
              <ArrowRight size={16} aria-hidden />
            </Link>
            )}
          </details>
        ))}
      </section>
      <div className="story-actions">
        <Link to="/landing">
          {t('about')}
          <ArrowRight />
        </Link>
        <Link to="/home">
          {t('read')}
          <ArrowRight />
        </Link>
      </div>
    </div>
  );
};

export default FAQ;
