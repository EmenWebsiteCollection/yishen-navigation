import React, { useState } from "react";
import { Button, Dialog, FormStatus } from "./CommunityUI.jsx";
import { errorMessage } from "./error-message.js";

const states = {
  available:"尚未发放邀请", inactive:"暂无有效邀请或资格", member:"已加入试点",
  pending:"等待兑换", application:"已有站内邀请",
};
const auditLabels = {
  invite_issued:"发放邀请", invite_revoked:"撤销邀请",
  membership_suspended:"停用试点资格", mentor_pilot_granted:"预开通宗主",
};
const auditDate = new Intl.DateTimeFormat("zh-CN",{
  timeZone:"Asia/Shanghai",dateStyle:"medium",timeStyle:"short",
});
const choices = {
  issue:{title:"批量发放邀请",eligible:["available","inactive"],done:"已生成邀请链接",
    description:"每份邀请绑定对应账号，需由对方登录后接受。"},
  revoke:{title:"批量撤销未用邀请",eligible:["pending","application"],done:"已撤销邀请",
    description:"撤销后，所选账号无法再使用当前邀请。已有成员资格继续有效。"},
};

export function BatchInvitations({ invite }) {
  const [input,setInput] = useState("");
  const [rows,setRows] = useState([]);
  const [selected,setSelected] = useState([]);
  const [confirmation,setConfirmation] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const operations = Object.entries(choices).map(([key,operation])=>({
    key,...operation,accounts:rows.filter(row=>row.ok && !row.needsLookup && selected.includes(row.account) && operation.eligible.includes(row.status))
      .map(row=>row.account),
  }));

  async function lookup(event) {
    event.preventDefault();
    const accounts = input.split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
    if (!accounts.length || accounts.length > 10) {
      setError("一次请输入 1 到 10 个账号编号，每行一个。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const {results} = await invite({action:"status",accounts});
      setRows(results);
      setSelected([]);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  async function apply() {
    const operation = confirmation;
    setBusy(true);
    setError("");
    try {
      const {results} = await invite({action:operation.key,accounts:operation.accounts});
      const outcomes = new Map(results.map(row=>[row.account,row]));
      setRows(previous=>previous.map(row=>{
        if (!row.ok) return row;
        const result = outcomes.get(row.account);
        if (!result) return row;
        if (!result.ok) return {...row,message:result.message,needsLookup:true,code:null};
        return {...row,...result,status:operation.key==="issue" ? "pending" : "inactive",
          code:result.code ?? null,message:operation.done,history:null};
      }));
      setSelected([]);
      setConfirmation(null);
    } catch (cause) { setError(errorMessage(cause)); }
    finally { setBusy(false); }
  }

  return <details className="ym-co-identity-legacy">
    <summary>批量查询与邀请</summary>
    <form className="ym-co-form" onSubmit={lookup}>
      <label>账号编号（每行一个）
        <textarea name="accounts" value={input} rows={4} maxLength={820} spellCheck={false} disabled={busy}
          placeholder="输入 UID、加入代码或旧加入编号" onChange={event=>{
            setInput(event.target.value);setRows([]);setSelected([]);setError("");
          }}/>
      </label>
      {!confirmation && <FormStatus error={error}/>}
      <Button type="submit" disabled={busy}>{busy && !confirmation ? "正在查询…" : "查询账号"}</Button>
    </form>
    {rows.length > 0 && <div className="ym-co-queue">
      <div className="ym-co-hero-actions">
        {operations.map(operation=><Button key={operation.key} disabled={busy || !operation.accounts.length}
          onClick={()=>{setError("");setConfirmation(operation);}}>{operation.title}（{operation.accounts.length}）</Button>)}
      </div>
      {rows.map((row,index)=><section className="ym-co-queue-item" key={row.account+":"+index}>
        <strong>{row.account}</strong>
        <p>{row.ok ? states[row.status] : row.message}</p>
        {row.ok && row.message && <p role="status">{row.message}</p>}
        {row.ok && !row.needsLookup && operations.some(operation=>operation.eligible.includes(row.status)) &&
          <label className="ym-co-check"><input type="checkbox" disabled={busy} checked={selected.includes(row.account)}
            aria-label={"选择 "+row.account} onChange={event=>{
              const checked = event.target.checked;
              setSelected(previous=>checked ? [...previous,row.account] : previous.filter(account=>account!==row.account));
            }}/>选择此账号</label>}
        {row.code && <label className="ym-co-code">邀请链接
          <input value={new URL("/#invite="+row.code,window.location.origin).href} readOnly
            onFocus={event=>event.currentTarget.select()}/>
        </label>}
        {Boolean(row.history?.length) && <ul>{row.history.map(event=><li key={event.id}>
          {auditLabels[event.action]} · {event.operator} · <time dateTime={event.date}>{auditDate.format(new Date(event.date))}</time>
        </li>)}</ul>}
      </section>)}
    </div>}
    {confirmation && <Dialog title={confirmation.title} busy={busy} close={()=>setConfirmation(null)}>
      <p>已选 {confirmation.accounts.length} 个账号。{confirmation.description}</p>
      <ul className="ym-review-confirm-list">{confirmation.accounts.map(account=><li key={account}>{account}</li>)}</ul>
      <FormStatus error={error}/>
      <div className="ym-co-hero-actions">
        <Button disabled={busy} onClick={()=>setConfirmation(null)}>取消</Button>
        <Button variant="primary" disabled={busy} onClick={apply}>{busy ? "正在处理…" : "确认处理"}</Button>
      </div>
    </Dialog>}
  </details>;
}
