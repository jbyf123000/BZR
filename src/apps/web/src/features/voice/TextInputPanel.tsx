import { useEffect, useRef, useState, type FormEvent } from "react";

export function TextInputPanel({ onSubmit }: { onSubmit: (text: string) => void }) {
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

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
      <label htmlFor="quick-note">文字记录</label>
      <textarea
        id="quick-note"
        ref={inputRef}
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={7}
        placeholder="例如：张明今天主动帮助同桌整理实验器材，值得表扬。"
      />
      <div className="text-capture-panel__footer">
        <span>{text.length} 字</span>
        <button className="primary-button" type="submit" disabled={!text.trim()}>
          添加记录
        </button>
      </div>
    </form>
  );
}
