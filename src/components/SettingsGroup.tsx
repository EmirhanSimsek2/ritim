import { useId, useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

type Props = {
  id: string;
  title: string;
  hint: string;
  defaultOpen?: boolean;
  children: ReactNode;
};

/**
 * Collapsible group of settings cards. The cards mount (and fetch) when the group is opened for the
 * first time and then stay mounted while it is closed, so typed text and one-time keys are not lost.
 */
export default function SettingsGroup({ id, title, hint, defaultOpen = false, children }: Props) {
  const bodyId = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [opened, setOpened] = useState(defaultOpen);
  return (
    <div className="settings-group" data-settings-group={id}>
      <h2 className="settings-group-heading">
        <button
          type="button"
          className="settings-group-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => {
            setOpened(true);
            setOpen(!open);
          }}
        >
          <span>
            <strong>{title}</strong> <small>{hint}</small>
          </span>
          <ChevronDown size={18} aria-hidden="true" />
        </button>
      </h2>
      <div className="settings-group-body" id={bodyId} hidden={!open}>
        {opened && children}
      </div>
    </div>
  );
}
