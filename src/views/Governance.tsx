import { useLayoutEffect } from 'react';
import {
  Link, useMatch, useNavigate, useParams,
} from 'react-router-dom';
import { Plus, Wallet } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import GovernanceAccount from '@/components/governance/GovernanceAccount';
import GovernancePolls from '@/components/governance/GovernancePolls';
import GovernanceVote from '@/components/governance/GovernanceVote';
import GovernanceCreate from '@/components/governance/GovernanceCreate';
import GovernanceHeader from '@/components/governance/GovernanceHeader';
import { useAeSdk } from '@/hooks/useAeSdk';
import '@/features/dao/components/funds/funds.css';

const Governance = () => {
  const { t } = useTranslation('governance');
  const { id: pollId } = useParams();
  const navigate = useNavigate();
  const creating = useMatch('/voting/create');
  const account = useMatch('/voting/account');
  const { activeAccount } = useAeSdk();

  const subpage = pollId || account?.pathname || creating?.pathname;
  useLayoutEffect(() => {
    if (subpage) window.scrollTo({ top: 0, behavior: 'instant' });
  }, [subpage]);

  let content = <GovernancePolls />;
  if (pollId) content = <GovernanceVote key={pollId} pollId={pollId} setActiveTab={() => navigate('/voting')} />;
  else if (account) content = <GovernanceAccount key={activeAccount} />;
  else if (creating) content = <GovernanceCreate />;

  return (
    <main className="ui-page governance-page gov-page fund-page network-page">
      <GovernanceHeader>
        <Link to="/voting/account" className="gov-button ui-secondary" aria-current={account ? 'page' : undefined}>
          <Wallet size={17} aria-hidden="true" />
          {t('experience.votingPower')}
        </Link>
        <Link to="/voting/create" className="gov-button ui-primary" aria-current={creating ? 'page' : undefined}>
          <Plus size={18} aria-hidden="true" />
          {t('experience.newPoll')}
        </Link>
      </GovernanceHeader>
      {content}
    </main>
  );
};

export default Governance;
