import { useEffect, useRef, useState, type FormEvent } from "react";
import type { CapturePurpose } from "../../lib/student-match";

export function TextInputPanel({
  onSubmit,
  purpose = "record",
}: {
  onSubmit: (text: string) => void;
  purpose?: CapturePurpose;
}) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const isQuery = purpose === "query";

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const value = text.trim();
    if (!value) return;
    onSubmit(value);
    setText("");
    inputRef.current?.focus();
  };

  return (
    <form className="text-capture-panel" onSubmit={handleSubmit}>
      <label htmlFor="quick-note">{isQuery ? "文字查询" : "文字记录"}</label>
      <textarea
        id="quick-note"
        ref={inputRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={7}
        placeholder={
          isQuery
            ? "例如：张明近 30 天课堂状态怎么样？"
            : "例如：张明今天主动帮助同桌整理实验器材，值得表扬。"
        }
      />
      <div className="text-capture-panel__footer">
        <span>{text.length} 字</span>
        <button className="primary-button" type="submit" disabled={!text.trim()}>
          {isQuery ? "查询近况" : "添加记录"}
        </button>
      </div>
    </form>
  );
}
