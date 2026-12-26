import { Power, Radio } from 'lucide-react';
import { Badge, Button } from '../ui';

interface AvailabilityToggleProps {
  isOnline: boolean;
  sending: boolean;
  onToggle: () => void;
}

export function AvailabilityToggle({ isOnline, sending, onToggle }: AvailabilityToggleProps) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      {isOnline ? (
        <Badge variant="emerald" icon={<Radio className="h-3 w-3 animate-pulse" />}>
          Sending GPS every 5s
        </Badge>
      ) : (
        <Badge variant="slate">GPS paused (backend TTL ≤60s)</Badge>
      )}
      <Button
        variant={isOnline ? 'outline' : 'primary'}
        size="sm"
        loading={sending}
        onClick={onToggle}
        leftIcon={<Power className="h-4 w-4" />}
      >
        {isOnline ? 'Pause GPS' : 'Go online'}
      </Button>
    </div>
  );
}
