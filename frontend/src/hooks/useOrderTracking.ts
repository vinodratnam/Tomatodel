import { useCallback, useEffect, useRef, useState } from 'react';
import { streamOrderTracking } from '../services/tracking';
import { DispatchStatus, OrderStatus } from '../types/order';
import {
  EtaStatus,
  TrackingConnectionState,
  TrackingEventFrame,
  TrackingLocationData,
  TrackingRiderLocation,
  TrackingSnapshotData,
  TrackingStatusData,
} from '../types/tracking';

const MAX_RECONNECT_DELAY_MS = 15_000;
const BASE_RECONNECT_DELAY_MS = 1_500;

export interface LiveTrackingState {
  connectionState: TrackingConnectionState;
  status: OrderStatus | null;
  dispatchStatus: DispatchStatus | null;
  assignedRiderId: string | null;
  rider: TrackingRiderLocation | null;
  etaSeconds: number | null;
  estimatedDeliveryAt: string | null;
  etaStatus: EtaStatus | null;
  distanceKm: number | null;
  lastEventId: string | null;
  lastUpdatedAt: string | null;
  error: string | null;
}

const INITIAL_STATE: LiveTrackingState = {
  connectionState: 'idle',
  status: null,
  dispatchStatus: null,
  assignedRiderId: null,
  rider: null,
  etaSeconds: null,
  estimatedDeliveryAt: null,
  etaStatus: null,
  distanceKm: null,
  lastEventId: null,
  lastUpdatedAt: null,
  error: null,
};

export function useOrderTracking(
  orderId: string | undefined,
  enabled: boolean,
  onStatusChange?: (status: OrderStatus, dispatchStatus?: DispatchStatus) => void
) {
  const [state, setState] = useState<LiveTrackingState>(INITIAL_STATE);
  const [reconnectToken, setReconnectToken] = useState(0);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  const reconnect = useCallback(() => {
    setReconnectToken((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!orderId || !enabled) {
      setState((prev) => ({ ...prev, connectionState: enabled ? 'idle' : 'closed' }));
      return;
    }

    let cancelled = false;
    let attempt = 0;
    let reconnectTimer: number | null = null;
    let activeController: AbortController | null = null;
    let terminalReached = false;

    const handleFrame = (frame: TrackingEventFrame) => {
      if (cancelled) return;

      if (frame.type === 'snapshot') {
        const snap = frame.data as unknown as TrackingSnapshotData;
        if (snap.status === 'DELIVERED' || snap.status === 'CANCELLED') {
          terminalReached = true;
        }
        setState({
          connectionState: terminalReached ? 'closed' : 'connected',
          status: snap.status,
          dispatchStatus: snap.dispatchStatus,
          assignedRiderId: snap.assignedRiderId ?? null,
          rider: snap.rider ?? null,
          etaSeconds: snap.etaSeconds ?? null,
          estimatedDeliveryAt: snap.estimatedDeliveryAt ?? null,
          etaStatus: snap.etaStatus ?? null,
          distanceKm: snap.distanceKm ?? null,
          lastEventId: frame.id,
          lastUpdatedAt: frame.timestamp,
          error: null,
        });
        onStatusChangeRef.current?.(snap.status, snap.dispatchStatus);
        if (terminalReached && activeController) {
          activeController.abort();
        }
        return;
      }

      if (frame.type === 'location') {
        const loc = frame.data as unknown as TrackingLocationData;
        setState((prev) => ({
          ...prev,
          rider: {
            lat: loc.lat,
            lng: loc.lng,
            ...(loc.heading !== undefined ? { heading: loc.heading } : {}),
            ...(loc.speed !== undefined ? { speed: loc.speed } : {}),
            lastSeenAt: frame.timestamp,
          },
          etaSeconds: loc.etaSeconds ?? null,
          estimatedDeliveryAt: loc.estimatedDeliveryAt ?? null,
          etaStatus: loc.etaStatus ?? prev.etaStatus,
          distanceKm: loc.distanceKm ?? null,
          lastEventId: frame.id,
          lastUpdatedAt: frame.timestamp,
        }));
        return;
      }

      if (frame.type === 'status') {
        const st = frame.data as unknown as TrackingStatusData;
        if (st.status === 'DELIVERED' || st.status === 'CANCELLED') {
          terminalReached = true;
        }
        setState((prev) => ({
          ...prev,
          connectionState: terminalReached ? 'closed' : prev.connectionState,
          status: st.status ?? prev.status,
          dispatchStatus: st.dispatchStatus ?? prev.dispatchStatus,
          assignedRiderId:
            st.assignedRiderId !== undefined ? st.assignedRiderId : prev.assignedRiderId,
          ...(terminalReached ? { etaSeconds: 0, etaStatus: 'COMPLETED' as EtaStatus } : {}),
          lastEventId: frame.id,
          lastUpdatedAt: frame.timestamp,
        }));
        if (st.status) {
          onStatusChangeRef.current?.(st.status, st.dispatchStatus);
        }
        if (terminalReached && activeController) {
          activeController.abort();
        }
      }
    };

    const connect = async () => {
      if (cancelled || terminalReached) return;
      activeController = new AbortController();

      setState((prev) => ({
        ...prev,
        connectionState: attempt === 0 ? 'connecting' : 'reconnecting',
        error: null,
      }));

      let fatalStatus = false;

      try {
        await streamOrderTracking({
          orderId,
          signal: activeController.signal,
          onOpen: () => {
            attempt = 0;
            if (!cancelled && !terminalReached) {
              setState((prev) => ({ ...prev, connectionState: 'connected', error: null }));
            }
          },
          onEvent: handleFrame,
          onError: (err, statusCode) => {
            if (statusCode === 401 || statusCode === 403 || statusCode === 404) {
              fatalStatus = true;
            }
            if (!cancelled) {
              setState((prev) => ({
                ...prev,
                connectionState: 'error',
                error: err.message,
              }));
            }
          },
        });
      } catch (err) {
        if (cancelled || terminalReached || activeController.signal.aborted) {
          return;
        }
        setState((prev) => ({
          ...prev,
          connectionState: 'reconnecting',
          error: err instanceof Error ? err.message : 'Tracking connection interrupted',
        }));
      }

      if (cancelled || terminalReached || fatalStatus) return;

      // Reconnect with bounded exponential backoff on unexpected stream close or network error.
      const delay = Math.min(BASE_RECONNECT_DELAY_MS * 2 ** attempt, MAX_RECONNECT_DELAY_MS);
      attempt += 1;
      setState((prev) => ({ ...prev, connectionState: 'reconnecting' }));
      reconnectTimer = window.setTimeout(() => {
        void connect();
      }, delay);
    };

    void connect();

    return () => {
      cancelled = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      if (activeController) {
        activeController.abort();
      }
    };
  }, [orderId, enabled, reconnectToken]);

  return { tracking: state, reconnect };
}
