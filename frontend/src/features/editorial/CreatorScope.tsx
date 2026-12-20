import type { CreatorDto } from '../../shared/types';
import { Button } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { Btn, platforms, useDesk } from './shared';

export function CreatorScope({ creator, disabled }: { creator: CreatorDto; disabled: boolean }) {
  return <AccountScope identity={'creator:'+creator.id} creator={creator} disabled={disabled}/>;
}

export function AccountScope({identity,creator,disabled}:{
  identity:string; creator:{name:string;platform:string;hidden?:boolean}; disabled:boolean;
}) {
  const { t, setPop, go, act, busy, page } = useDesk();
  const toast = useToast();
  const profile = t?.profile;
  const key = identity;
  const selected = profile?.accounts.includes(key) && profile.platforms.includes(creator.platform);
  if (creator.hidden || !platforms[creator.platform]) return null;
  const choose = () => {
    if (!profile || page === 'profile') return go('profile');
    const next = {
      ...profile,
      accounts: [...new Set([...profile.accounts,key])],
      platforms: [...new Set([...profile.platforms,creator.platform])],
    };
    const save = async () => {
      if (await act('profile', {profile: next})) {
        setPop(null);
        toast.notify('已加入「' + profile.name + '」的研究范围', 'success');
      }
    };
    setPop({title:'加入本赛道研究',node:<div className="stack">
      <p>将「{creator.name}」加入「{profile.name}」。已入库的作品会按赛道时段和关键词参与研究。</p>
      {!profile.platforms.includes(creator.platform) && <p>同时启用{platforms[creator.platform]}作为研究来源。</p>}
      {t?.schedule.enabled && <p>更改研究范围会暂停定时研究，需要重新授权。</p>}
      <div className="row wrap">
        <Btn onClick={() => setPop(null)}>取消</Btn>
        <Btn variant="primary" onClick={() => void save()}>确认加入</Btn>
      </div>
    </div>});
  };
  return <div className="creator-scope">
    <span><b>{profile?.name || '尚未设置赛道'}</b>{profile && (selected ? '　已参与研究' : '　未参与研究')}</span>
    {selected ?
      <Button size="sm" variant="secondary" onClick={() => go('intel')}>查看情报中心</Button> :
      <Button size="sm" variant="secondary" disabled={busy || disabled} onClick={choose}>
        {!profile ? '设置赛道' : page === 'profile' ? '选择研究账号' : '加入本赛道'}
      </Button>}
  </div>;
}
