import React, { useEffect, useId, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Check, Lightbulb, X } from 'lucide-react';
import './Guide.css';
const guideSymbol=new URL('../../../../assets/branding/generated/clt-symbol.png',import.meta.url).href;

const topics = ['Start here', 'Your first project', 'Try an example', 'Read the results', 'Words explained'] as const;
const glossary = [
  ['Law', 'A rule you want the software to follow. For example: an order must contain at least one item. A proposed law still needs review.'],
  ['Equation', 'A rule written with numbers and symbols. For example: total = price × quantity. Each value needs a clear meaning.'],
  ['Assumption / axiom', 'Something a rule takes for granted. For example: all prices use the same currency. A result depends on its assumptions.'],
  ['Model', 'A simplified description of how something works. It can leave out details that matter in the real software.'],
  ['Entity', 'A thing the project talks about, such as an order, a sensor or an account.'],
  ['State', 'The information describing a system at a particular moment, such as an account balance.'],
  ['Transformation', 'A described change, such as adding a payment to an account balance.'],
  ['Objective', 'A goal you want to reach, such as reducing waiting time. Recording a goal does not mean it has been reached.'],
  ['Source binding', 'A saved link between a CLT record and the code it describes. It helps CLT notice when that code changes.'],
  ['Evidence', 'A record of what was actually checked and the result. It might describe a test or a check of a mathematical model.'],
  ['DNA', 'The project summary. It points to the main ideas, rules and other CLT records for the project.'],
  ['Evolution', 'A recorded change: what changed, why, what was checked and what is still unknown.'],
  ['Knowledge', 'Definitions, explanations and other useful information saved for the project.'],
  ['MCP', 'The connection that lets your AI agent use CLT’s tools. You set it up in Agents & MCP. A saved setting still needs to be loaded by the agent app.'],
  ['Stale', 'Something used by an earlier check has changed. The old result needs review and may need to be checked again.'],
] as const;

export function CltGuideButton({ className = 'clt-guide-trigger', label = 'CLT guide' }: { className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); requestAnimationFrame(() => trigger.current?.focus()); };
  return <><button ref={trigger} className={className} aria-haspopup="dialog" onClick={() => setOpen(true)}><BookOpen size={17}/><span>{label}</span></button>{open && <CltGuide onClose={close}/>}</>;
}

function CltGuide({ onClose }: { onClose: () => void }) {
  const [topic, setTopic] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const navigated = useRef(false);
  const id = useId();
  useEffect(() => { const element = dialog.current; element?.showModal(); return () => element?.close(); }, []);
  useEffect(() => { if (navigated.current) { heading.current?.focus(); body.current?.scrollTo(0, 0); } }, [topic]);
  const navigate = (index: number) => { navigated.current = true; setTopic(index); };
  return <dialog ref={dialog} className="clt-guide-dialog" aria-labelledby={id} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <header className="clt-guide-header"><div className="clt-guide-brand"><img className="clt-brand-icon" src={guideSymbol} alt="" width={806} height={410}/><div><span>A SMALL GUIDE TO</span><h2 id={id}>Understanding your software</h2></div></div><button autoFocus className="clt-guide-close" onClick={onClose} aria-label="Close CLT guide"><X size={20}/></button></header>
    <div className="clt-guide-layout"><nav className="clt-guide-nav" aria-label="CLT guide topics">{topics.map((label, index) => <button key={label} aria-current={topic === index ? 'page' : undefined} onClick={() => navigate(index)}><span>{index + 1}</span>{label}</button>)}</nav>
      <div className="clt-guide-body" ref={body}><span className="clt-guide-kicker">{topic + 1} OF {topics.length} · CLT BASICS</span><h3 ref={heading} tabIndex={-1}>{topics[topic]}</h3>
        {topic === 0 && <StartHere/>}
        {topic === 1 && <FirstProject/>}
        {topic === 2 && <Examples/>}
        {topic === 3 && <ReadResults/>}
        {topic === 4 && <Glossary/>}
      </div>
    </div>
    <footer className="clt-guide-footer"><button className="clt-guide-button" disabled={topic === 0} onClick={() => navigate(topic - 1)}><ArrowLeft size={15}/>Back</button><span>{topic + 1} / {topics.length}</span>{topic < topics.length - 1 ? <button className="clt-guide-button clt-guide-primary" onClick={() => navigate(topic + 1)}>Next<ArrowRight size={15}/></button> : <button className="clt-guide-button clt-guide-primary" onClick={onClose}>Done<Check size={15}/></button>}</footer>
  </dialog>;
}

function Note({ children }: { children: React.ReactNode }) { return <div className="clt-guide-note"><Lightbulb size={19}/><div>{children}</div></div>; }

function StartHere() {
  return <><p className="clt-guide-lead">Think of CLT as a notebook linked to your code.</p><p>It helps you keep track of what your software is meant to do, the calculations it uses, and why it changed. CLT stands for Computational Laws Theory. You can start without knowing the theory or writing equations yourself.</p>
    <div className="clt-guide-questions"><strong>Use it to ask:</strong><ul><li>What rules does my software follow?</li><li>Where do its numbers come from?</li><li>What did we check?</li><li>What might need another look after a change?</li></ul></div>
    <h4>Who does what?</h4><div className="clt-guide-roles"><article><strong>You choose</strong><p>Explain what you want. Review the proposed rules and ask questions when something is unclear.</p></article><article><strong>Your AI agent investigates</strong><p>It reads the code and tests, suggests rules and equations, and can make requested changes.</p></article><article><strong>CLT keeps the record</strong><p>It watches saved files, stores the explanations and links, and runs the kinds of checks it supports.</p></article></div>
    <Note>Watching a file change does not explain what the change means. Ask your agent to discover or update the rules, then review what it found.</Note>
    <h4>Start with one question</h4><p>“How is the total calculated?” is enough. You do not need to describe the whole system on your first try.</p></>;
}

function FirstProject() {
  const steps = [
    ['Add your project', 'In CLT desktop, choose Add project and select your software’s folder. Review initialization. CLT adds a .clt folder for its records alongside your code.'],
    ['Capture one rule manually', 'Open Explorer → Your first rule. Choose a feature or source file, state what must stay true, preserve assumptions and unknowns, then review before saving. The local draft can be paused and resumed without an external agent.'],
    ['Connect your agent (optional)', 'Open Agents & MCP. Choose your agent, review the settings and apply them. MCP is simply the connection to CLT’s tools. Restart or reload the agent if needed.'],
    ['Ask it to look around', 'Choose Work with agent, then Discover laws & equations. Start with a small part of the project, such as pricing or a calculation.'],
    ['Review and send', 'Open Codex and send the prepared draft. With Cursor or Claude, copy the instructions and paste them into the agent. Claude also needs separately approved access to your project files; connecting CLT alone does not provide that access. Opening an app does not send a message.'],
    ['Run a supported check', 'In Your first rule, supply explicit inputs for a calculation or check a supported Boolean model property. Read what the result establishes: model evidence is separate from implementation testing.'],
    ['Observe a controlled edit', 'Save a small reversible source edit in your usual editor and inspect which earlier evidence became stale. Rerun a scoped implementation test to detect a source defect; a stale warning alone does not detect the defect.'],
    ['Read what it found', 'Return to Explorer and open System. Read each proposed rule, its assumptions, source link and evidence. Ask the agent to explain anything unclear in everyday words.'],
  ];
  return <><p className="clt-guide-lead">Try understanding one part before changing it.</p><p>These steps use the macOS desktop app. A browser Explorer can show records, but it cannot open a local agent for you.</p><ol className="clt-guide-steps">{steps.map(([title, description], index) => <li key={title}><span className="clt-guide-step-number" aria-hidden="true">{index + 1}</span><strong>{title}</strong><p>{description}</p></li>)}</ol>
    <div className="clt-guide-ask"><span>AN EXAMPLE REQUEST</span><blockquote>Explain how this project calculates a total. Show me the formula, what each value means, and where it appears in the code. Save the useful rules in CLT. Keep the application’s behavior unchanged.</blockquote></div>
    <h4>When you want a change</h4><p>Choose <strong>Work with agent → Ask for a change</strong>. Describe the result you want. Ask the agent to update the code, the related CLT records and the checks together.</p><Note>Keep CLT running while you work so it can observe saved changes. New rules appear after the agent saves them. Continuous background AI discovery is not part of this version.</Note></>;
}

const examples = [
  { id: 'builder', audience: 'Building with AI', title: 'An order total', question: 'Why does the app show this total?', first: 'Price per item', second: 'Number of items', a: 12, b: 3, minA: 1, minB: 1, maxA: 30, maxB: 10, formula: 'total = price × quantity', code: 'total = pricePerItem * quantity', calculate: (a: number, b: number) => a * b, unit: 'currency units', assumption: 'Every item has the same price. This simple example leaves out tax and discounts.', rule: 'The number of items must be a whole number of at least 1.', request: 'Find how my app calculates an order total. Are tax, discounts or rounding included?' },
  { id: 'scientist', audience: 'Science', title: 'A distance estimate', question: 'What does this calculation assume?', first: 'Speed (metres per second)', second: 'Time (seconds)', a: 2, b: 3, minA: 0, minB: 0, maxA: 10, maxB: 20, formula: 'distance = speed × time', code: 'distance = speed * time', calculate: (a: number, b: number) => a * b, unit: 'metres', assumption: 'Speed stays constant for the whole time. The values use compatible units.', rule: 'Time must be zero or greater.', request: 'Find the equations used in this calculation. Explain the units, assumptions and how the results were checked.' },
  { id: 'mathematician', audience: 'Mathematics', title: 'A simple average', question: 'When does this formula make sense?', first: 'Sum of the values', second: 'Number of values', a: 12, b: 3, minA: 0, minB: 1, maxA: 30, maxB: 10, formula: 'average = sum ÷ count', code: 'average = sum / count', calculate: (a: number, b: number) => a / b, unit: '', assumption: 'Every value has equal weight. We have at least one value.', rule: 'Count must be greater than zero; division by zero is not allowed.', request: 'Find the formulas used here. State their variables, allowed inputs and assumptions. Tell me which checks CLT supports.' },
] as const;
type Example = typeof examples[number];
function Examples() {
  const [selected, setSelected] = useState<Example>(examples[0]);
  return <><p className="clt-guide-lead">The same idea works for an app, an experiment or a formula.</p><p>These are learning examples, not findings from your project. Choose one, then move the sliders.</p><div className="clt-guide-audiences" role="group" aria-label="Choose a learning example">{examples.map(example => <button key={example.id} aria-pressed={selected.id === example.id} onClick={() => setSelected(example)}>{example.audience}</button>)}</div><WorkedExample key={selected.id} example={selected}/></>;
}
function WorkedExample({ example }: { example: Example }) {
  const [a, setA] = useState<number>(example.a), [b, setB] = useState<number>(example.b);
  const id = useId();
  const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 3 });
  const result = number.format(example.calculate(a, b));
  return <div className="clt-guide-example"><h4>{example.title}</h4><p>{example.question}</p><div className="clt-guide-formula"><code>{example.formula}</code></div><div className="clt-guide-sliders"><label htmlFor={id + '-a'}>{example.first}<output htmlFor={id + '-a'}>{a}</output><input id={id + '-a'} type="range" min={example.minA} max={example.maxA} step={1} value={a} onChange={event => setA(Number(event.target.value))}/></label><label htmlFor={id + '-b'}>{example.second}<output htmlFor={id + '-b'}>{b}</output><input id={id + '-b'} type="range" min={example.minB} max={example.maxB} step={1} value={b} onChange={event => setB(Number(event.target.value))}/></label></div><div className="clt-guide-answer" aria-live="polite"><span>RESULT</span><strong>{result} <small>{example.unit}</small></strong>{example.id === 'mathematician' && a % b !== 0 && <small>Shown rounded to 3 decimal places.</small>}</div>
    <dl className="clt-guide-example-details"><dt>Equation</dt><dd>The calculation above, with each value named.</dd><dt>A rule</dt><dd>{example.rule}</dd><dt>Assumptions</dt><dd>{example.assumption}</dd><dt>Example code</dt><dd><code>{example.code}</code><span>A source link would point to the actual code in your project.</span></dd><dt>A useful check</dt><dd>Compare a few expected answers with the program’s answers. Then check the edge cases, such as the smallest allowed input.</dd></dl><div className="clt-guide-ask"><span>ASK YOUR AGENT</span><blockquote>{example.request}</blockquote></div><Note>A correct answer for one input is one piece of evidence. It does not establish that every input, every code path or the real-world model is correct.</Note></div>;
}

function ReadResults() {
  return <><p className="clt-guide-lead">For each rule, ask: what does it say, and why should I trust it?</p><ol className="clt-guide-reading"><li><strong>Read the rule.</strong> Does it describe what you want? Ask the agent for an example in everyday language.</li><li><strong>Check the assumptions.</strong> Are the inputs, units and conditions right for your project?</li><li><strong>Follow the source link.</strong> Is it connected to the code that actually performs the calculation?</li><li><strong>Read the evidence.</strong> What was checked? What was left out? Has the code changed since that check?</li></ol>
    <h4>Where to look in Explorer</h4><dl className="clt-guide-definitions"><dt>System</dt><dd>The project’s saved ideas, rules, equations and links. Start here.</dd><dt>Activity</dt><dd>A list of observed edits and CLT events. “Live” means the connection is receiving updates.</dd><dt>Evolution</dt><dd>Recorded changes, their reasons, checks and open questions.</dd><dt>Knowledge</dt><dd>Information you can reuse. Review its assumptions before using it in another project.</dd></dl>
    <h4>Record status and check results</h4><dl className="clt-guide-definitions"><dt>Proposed</dt><dd>A suggestion has been recorded. It still needs review.</dd><dt>Proven in model</dt><dd>A supported mathematical check passed under the recorded assumptions. The actual code and real-world behavior need their own evidence.</dd><dt>Counterexample</dt><dd>The model checker found a case that breaks the rule. Ask the agent to explain that case.</dd><dt>Unsupported or unknown</dt><dd>CLT could not establish the result with its available checks. Ask what remains untested.</dd><dt>Stale</dt><dd>A source file or another input used by earlier evidence changed. Review and check again.</dd></dl>
    <details className="clt-guide-faq"><summary>Why is my project mostly empty?</summary><p>Adding a folder starts observation and indexing. It does not discover meaningful laws by itself. Send a discovery request to a connected agent and let it save justified records.</p></details><details className="clt-guide-faq"><summary>The agent finished. Why is the evolution still open?</summary><p>Finishing code or pushing to Git does not close a CLT record. In Evolution, choose Review and finalize. Check the source changes, evidence and open questions. If a check blocks finalization, ask the agent to address that reason. When the record is ready, review and finalize it. Finalized means the history was saved; unknown checks remain unknown.</p></details><details className="clt-guide-faq"><summary>Does “Live” mean everything is correct?</summary><p>No. It describes the update connection. Read each rule’s assumptions and evidence separately.</p></details><details className="clt-guide-faq"><summary>Can an AI explanation be wrong?</summary><p>Yes. Compare it with your intended behavior, source code and actual tests. Ask the agent to show its sources and state what it does not know.</p></details></>;
}

function Glossary() {
  const [search, setSearch] = useState('');
  const id = useId();
  const found = glossary.filter(([term, definition]) => (term + ' ' + definition).toLowerCase().includes(search.toLowerCase().trim()));
  return <><p className="clt-guide-lead">You can use CLT before learning all of these words.</p><p>Look up a term whenever you need it.</p><label className="clt-guide-search-label" htmlFor={id}>Find a word</label><input id={id} className="clt-guide-search" type="search" placeholder="Try law, MCP or stale…" value={search} onChange={event => setSearch(event.target.value)}/><dl className="clt-guide-definitions">{found.map(([term, definition]) => <React.Fragment key={term}><dt>{term}</dt><dd>{definition}</dd></React.Fragment>)}</dl>{!found.length && <p role="status">No match. Try a shorter word.</p>}</>;
}
