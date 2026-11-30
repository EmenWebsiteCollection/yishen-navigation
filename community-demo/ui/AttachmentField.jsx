import React, { useId, useRef } from "react";
import { attachmentExtension, attachmentLimit, attachmentTypes } from "../shared/content.js";

const acceptedFiles = Object.keys(attachmentTypes).map(extension => "." + extension).join(",");

export function AttachmentField({ file, onChange, onProblem, disabled }) {
  const picker = useRef(null);
  const chooseButton = useRef(null);
  const hint = useId();

  function select(event) {
    const selected = event.target.files[0];
    event.target.value = "";
    if (!selected) return;
    if (!attachmentExtension(selected.name.trim())) return onProblem("请选择 PDF、PNG 或 JPG 文件。");
    if (!selected.size) return onProblem("附件是空文件，请重新选择。");
    if (selected.size > attachmentLimit) return onProblem("附件最多 5 MB。");
    onChange(selected);
  }

  function remove() {
    onChange(null);
    chooseButton.current.focus();
  }

  return <div className="ym-co-attachment-field">
    <input ref={picker} type="file" name="attachment" hidden accept={acceptedFiles} disabled={disabled} onChange={select}/>
    <div className="ym-co-attachment-actions">
      <button ref={chooseButton} type="button" className="ym-co-quiet ym-co-attachment-choose"
        aria-describedby={hint} disabled={disabled} onClick={() => picker.current.click()}>添加附件</button>
      <span className="ym-co-attachment-name" role="status">{file?.name}</span>
      {file && <button type="button" className="ym-co-quiet" onClick={remove} disabled={disabled}>移除附件</button>}
    </div>
    <small id={hint}>PDF、PNG 或 JPG，最多 5 MB。</small>
  </div>;
}
