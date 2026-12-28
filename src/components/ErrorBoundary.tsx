import React from 'react';
import '../features/discovery/Story.css';
import i18n from '../i18n';

type Props = { children: React.ReactNode };
type State = { hasError: boolean };

export default class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() { return { hasError: true }; }

  render() {
    const { hasError } = this.state;
    const { children } = this.props;
    if (hasError) {
      return (
        <main className="story-page story-lost story-crash">
          <section className="story-cover">
            <div>
              <span className="story-label">Superhero</span>
              <h1>{i18n.t('discovery.broken')}</h1>
              <p>{i18n.t('discovery.brokenBody')}</p>
              <div className="story-actions">
                <button type="button" className="story-go" onClick={() => window.location.reload()}>{i18n.t('discovery.reload')}</button>
                <a href="/">{i18n.t('discovery.join')}</a>
              </div>
            </div>
            <div aria-hidden className="strip-art strip-art--find" />
          </section>
        </main>
      );
    }
    return children;
  }
}
