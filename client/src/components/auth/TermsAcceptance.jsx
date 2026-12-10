import { Link } from "react-router-dom";

export default function TermsAcceptance({ checked, onChange, disabled = false }) {
  return (
    <label className="flex items-start gap-2.5 text-[13px] text-text-muted leading-snug cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        disabled={disabled}
        className="mt-0.5 h-4 w-4 flex-none accent-[#1f6feb] cursor-pointer"
      />
      <span>
        I agree to the{" "}
        <Link to="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-accent-blue hover:underline">Terms of Use</Link>
        , the{" "}
        <Link to="/acceptable-use" target="_blank" rel="noopener noreferrer" className="font-medium text-accent-blue hover:underline">Acceptable Use rules</Link>
        {" "}and the{" "}
        <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-accent-blue hover:underline">Privacy Policy</Link>.
      </span>
    </label>
  );
}
