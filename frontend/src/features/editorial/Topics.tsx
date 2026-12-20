import { readingDialog, useReadings } from './Transcript';
import { Direction, Findings } from './Direction';
import { CaseButton } from './WorkedCase';
import { useState } from 'react';
import { useApp } from '../../state/AppContext';
import { useDesk, Btn, Title, Empty, Tabs, Materials, date, status, who } from './shared';
import { Glyph } from './Symbol';

function NewTopic() {
  const { act, go } = useDesk();
  const [title, set] = useState(''),
    [text, note] = useState('');
  return (
    <div className="stack">
      <label>
        这次想讲什么？
        <input value={title} onChange={(e) => set(e.target.value)} placeholder="写下具体题目" />
      </label>
      <label>
        想从哪里讲起？
        <textarea value={text} onChange={(e) => note(e.target.value)} placeholder="选填" />
      </label>
      <Btn
        variant="primary"
        onClick={async () => {
          const res = await act('topic', { title, text });
          if (res) go('topics', res.topicId);
        }}
      >
        存入选题库
      </Btn>
    </div>
  );
}
function Angle({ id, initial }: { id: string; initial: string }) {
  const [text, set] = useState(initial);
  const { act, setPop } = useDesk();
  return (
    <div className="stack">
      <label>
        新的切入点
        <textarea rows={5} value={text} onChange={(e) => set(e.target.value)} />
      </label>
      <Btn
        variant="primary"
        onClick={async () => {
          if (await act('topic', { topicId: id, action: 'angle', text })) setPop(null);
        }}
      >
        保留这个角度
      </Btn>
    </div>
  );
}
export function Topics() {
  const { t, desk, go, topic, setTopic, setPop, page, launch, act, showRun } = useDesk();
  const entries = useReadings();
  const home = page === 'today';
  const [sample,showSample] = useState('');
  const [tab, select] = useState('全部');
  const [mobile, open] = useState(false);
  const [query, setQuery] = useState('');
  const reports = (t?.runs ?? []).filter((v) => v.flow.id === 'A' && v.state !== 'cancelled');
  const report = reports.find((r) => r.outputs.topics);
  const current = reports[0];
  const list = (t?.topics ?? []).filter(
    (v) =>
      (!home || v.report === report?.id) &&
      v.title.includes(query),
  );
  const visible = list.filter(
    (v) => tab === '全部' || (tab === '收藏' ? v.saved : tab === '已采用' ? v.projectId : !v.projectId),
  );
  const v = visible.find((m) => m.id === topic) || visible[0];
  const add = () => setPop({ title: '自建选题', node: <NewTopic /> });
  const start = () => launch({ flowId: 'A' });
  const active = t?.runs.find((v) => v.projectId);
  const sources = (v?.sources ?? []).filter((id) => !id.startsWith('comment:'));
  const study = t?.runs.find((r) => r.id === v?.report);
  const commission = t?.runs.find((r) => r.topicId === v?.id && r.commission)?.commission;
  const findings = study?.outputs.research?.findings?.filter((f) => sources.includes(f.id));
  const alt = () =>
    v.alternate
      ? void act('topic', { topicId: v.id, action: 'angle', text: '' })
      : setPop({ title: '换个角度', node: <Angle id={v.id} initial={v.angle} /> });
  return (
    <div className={'content ' + (mobile ? 'show-detail' : '')}>
      <Title
        detail={
          home
            ? report
              ? date(report.createdAt).split(' ')[0] + '　·　' + list.length + ' 个选题'
              : t?.profile.name
            : list.length + ' 个选题'
        }
      >
        {active && home && (
          <Btn icon="edit" variant="flat" onClick={() => go('editor', active.projectId)}>
            继续上次编导
          </Btn>
        )}
        <Btn icon="plus" onClick={add}>
          自建选题
        </Btn>
        {home && (
          <Btn icon="redo" onClick={start}>
            {report ? '重新研究' : '开始研究'}
          </Btn>
        )}
      </Title>
      {home && current && current.id !== report?.id && (
        <button className="notice" onClick={() => go('flows', current.id)}>
          本次研究 · {status(current)}　{current.issues[0]}　查看进度 →
        </button>
      )}
      {home && report && (
        <details className="research-meta" key={report.id}>
          <summary>
            {date(report.createdAt)}　·　{report.sources?.length ?? 0} 条材料
            {report.issues.length ? '　·　' + report.issues.length + ' 项缺口' : ''}　查看依据
          </summary>
          <p>
            {report.researchIds?.length ? '指定材料研究' : '全赛道研究'}　·　{report.profile.name}　·　回看 {report.profile.hours} 小时
            　·　{report.profile.accounts?.length ?? 0} 个赛道账号
          </p>
          <Btn onClick={()=>showSample(sample===report.id?'':report.id)}>
            {sample===report.id?'收起取样':'查看本次实际取样'}
          </Btn>
          {sample===report.id && <div className="research-evidence">
            <Materials ids={report.sources} run={report}/>
          </div>}
          {report.outputs.topics?.text && <p className="prose">{report.outputs.topics.text}</p>}
          {report.outputs.research?.text && <p className="prose">{report.outputs.research.text}</p>}
          {report.issues.map((m) => (
            <p key={m}>{m}</p>
          ))}
          <Btn onClick={() => go('intel')}>查看账号对比和最新情报</Btn>
        </details>
      )}
      {!list.length && !query ? (
        <Empty
          title={
            home
              ? report
                ? '本次没有合适的选题'
                : current
                  ? '研究尚未完成'
                  : '今天从哪些材料开始？'
              : '把值得写的题目留在这里'
          }
          detail={
            home
              ? report?.outputs.topics.text ||
                current?.issues.join('　') ||
                '可从已入库的热点、对标作品和爆款视频开始，也可以直接写下题目。'
              : '在今日选题里收藏，或直接新建一个选题。'
          }
        >
          {home && (
            <Btn icon="radar" onClick={() => go('intel')}>
              查看情报 · {desk.sources.length}
            </Btn>
          )}
          {home && <CaseButton />}
          <Btn
            variant="primary"
            onClick={() =>
              home
                ? current
                  ? go('flows', current.id)
                  : desk.sources.length
                    ? start()
                    : go('intel')
                : add()
            }
          >
            {home
              ? current
                ? '查看研究记录'
                : desk.sources.length
                  ? '用现有材料研究'
                  : '导入材料'
              : '新建题目'}
          </Btn>
        </Empty>
      ) : (
        <div className="columns">
          <section className="choices scroll">
            {!home && (
              <input
                aria-label="搜索选题"
                placeholder="搜索选题"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            <Tabs items={['全部', '待定', '收藏', '已采用']} active={tab} onPick={select} />
            {visible.map((m, i) => (
              <button
                key={m.id}
                className={'choice ' + (m.id === v.id ? 'active' : '')}
                onClick={() => {
                  setTopic(m.id);
                  open(true);
                }}
              >
                <b>{String(i + 1).padStart(2, '0')}</b>
                <div>
                  <strong>{m.title}</strong>
                  <div className="sub">
                    {m.projectId ? '已采用' : m.report ? '研究推荐' : '自建选题'}　·　
                    {m.sources?.length ? m.sources.length + ' 条材料' : date(m.createdAt)}
                    {m.saved && <Glyph name="pin" size={14} />}
                  </div>
                </div>
              </button>
            ))}
            {!visible.length && <p className="hint">没有符合条件的题目</p>}
          </section>
          {t && v && (
            <article className="feature">
              <button className="backlink" onClick={() => open(false)}>
                ← 返回选题列表
              </button>
              <section className="scroll grow" key={v.id}>
                <div className="intro">
                  {/摄影|拍照|影像/.test(t.profile.name) && (
                    <img className="camera" alt="" src={new URL('./camera.svg', import.meta.url).href} />
                  )}
                  <div className="eyebrow">
                    <i />
                    {v.report ? '推荐选题' : '自建选题'}
                    <span>/</span>
                    {t.profile.name}
                  </div>
                  <h2>{v.title}</h2>
                </div>
                <div className="inside">
                  {v.reason && (
                    <>
                      <h3>为什么值得拍</h3>
                      <p>{v.reason}</p>
                    </>
                  )}
                  <Direction
                    label={commission ? '确认的选题' : '编导建议'}
                    value={commission?.brief || v.brief}
                    facts={commission?.facts}
                  />
                  <h3>和业务的结合</h3>
                  <p>{v.business}</p>
                  {(v.alternate || v.angle) && (
                    <>
                      <h3>从这里切入</h3>
                      <p>{v.alternate || v.angle}</p>
                    </>
                  )}
                  <Findings snapshot={study?.snapshot} rows={findings} />
                  {!!sources.length && (
                    <>
                      <div className="subheading">
                        原始材料 <span>{sources.length}</span>
                      </div>
                      {sources.map((id) => {
                        const entry = entries.get(id);
                        return entry && (
                          <Btn key={id} onClick={() => setPop(readingDialog(entry))}>
                            第 {entry.number} 条 · 逐段对读 · {entry.parts.length} 段
                          </Btn>
                        );
                      })}
                      <Materials ids={sources} snapshot={study?.snapshot} />
                    </>
                  )}
                  {v.report && (
                    <Btn variant="flat" onClick={() => showRun(t.runs.find((r) => r.id === v.report)!)}>
                      查看研究依据
                    </Btn>
                  )}
                </div>
              </section>
              <footer>
                <Btn
                  variant="flat"
                  icon="pin"
                  onClick={() =>
                    void act('topic', { action: v.saved ? 'unsave' : 'save', topicId: v.id })
                  }
                >
                  {v.saved ? '已收藏' : '收藏'}
                </Btn>
                {!v.projectId && (
                  <Btn icon="redo" variant="flat" onClick={alt}>
                    {v.alternate ? '撤销新角度' : '换个角度'}
                  </Btn>
                )}
                <div className="stretch" />
                <Btn
                  variant="primary"
                  onClick={() => (v.projectId ? go('editor', v.projectId) : launch({ topicId: v.id }))}
                >
                  {v.projectId ? '继续编导' : '确认选题，开始编导'}
                  <Glyph name="arrow" size={16} />
                </Btn>
              </footer>
            </article>
          )}
        </div>
      )}
    </div>
  );
}

function AttachProject() {
  const { projects } = useApp();
  const { go, t, act } = useDesk();
  return (
    <div className="stack">
      <p>关联后，文案和原有历史都在当前赛道打开。</p>
      {projects
        .filter((p) => !t?.topics.some((v) => v.projectId === p.id))
        .map((p) => (
          <Btn
            key={p.id}
            onClick={async () => {
              const v = await act('decide', { flowId: 'C', projectId: p.id, confirmed: true });
              if (v) go('editor', p.id);
            }}
          >
            {p.title}
          </Btn>
        ))}
      {!projects.length && <p>暂无项目</p>}
    </div>
  );
}

export function ScriptLibrary() {
  const { setPage } = useApp();
  const { go, t, setPop } = useDesk();
  const [q, set] = useState('');
  const items = (t?.topics ?? []).filter((m) => m.projectId && m.title.includes(q));
  const attach = () => setPop({ title: '关联原项目', node: <AttachProject /> });
  return (
    <div className="content scroll">
      <Title>
        <Btn onClick={() => setPage('workspace')}>原项目</Btn>
        <Btn icon="link" onClick={attach}>
          关联已有稿件
        </Btn>
      </Title>
      <input placeholder="按选题搜索" value={q} onChange={(e) => set(e.target.value)} />
      {items.map((m) => {
        const r = t?.runs.find((r) => r.projectId === m.projectId);
        return (
          <button key={m.id} className="listing" onClick={() => go('editor', m.projectId)}>
            <div>
              <h3>{m.title}</h3>
              <small>
                {r && who(r.executor)}　·　{date(r?.updatedAt)}
              </small>
            </div>
            <b>{r?.scriptStatus || '已关联'}</b>
            <Glyph name="right" />
          </button>
        );
      })}
      {!items.length && (
        <Empty title="这里保存每个题目的文案和版本">
          <Btn onClick={() => go('topics')}>选择题目</Btn>
        </Empty>
      )}
    </div>
  );
}
