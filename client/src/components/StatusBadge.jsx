const STATUS_MAP = {
  waiting: {
    label: 'Waiting',
    classes: 'bg-bg text-text border-border',
  },
  serving: {
    label: 'Serving',
    classes: 'bg-accent-tint text-accent-dark border-accent',
  },
  completed: {
    label: 'Completed',
    classes: 'bg-bg text-text-secondary border-border',
  },
  no_show: {
    label: 'No-show',
    classes: 'bg-bg text-text-secondary border-border',
  },
  cancelled: {
    label: 'Cancelled',
    classes: 'bg-bg text-text-secondary border-border',
  },
};

export function formatTicketStatus(status) {
  return STATUS_MAP[status]?.label ?? 'Unknown';
}

export function StatusBadge({ status }) {
  const config = STATUS_MAP[status] ?? {
    label: formatTicketStatus(status),
    classes: 'bg-bg text-text-secondary border-border',
  };

  return (
    <span
      className={`inline-flex items-center rounded-[8px] border px-2.5 py-0.5 text-[12px] font-semibold ${config.classes}`}
    >
      {config.label}
    </span>
  );
}
