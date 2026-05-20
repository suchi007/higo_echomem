import { Injectable } from '@nestjs/common';

interface ConnectedObjectInvocationPayload {
  user_id: string;
  connection_id: string;
  object_id: string;
  object_type: string;
  object_idempotency_key: string;
  call_id: string;
  tool_name: string;
  args: unknown;
  issued_at: number;
}

interface ConnectedObjectInvocationEvent {
  eventIndex: number;
  payload: ConnectedObjectInvocationPayload;
}

interface UserInvocationStreamState {
  nextEventIndex: number;
  retainedEvents: ConnectedObjectInvocationEvent[];
  subscribers: Set<(event: ConnectedObjectInvocationEvent) => void>;
}

const MAX_RETAINED_EVENTS = 1000;

@Injectable()
export class ConnectedObjectInvocationHubService {
  private readonly connectionStates = new Map<string, UserInvocationStreamState>();

  getNextEventIndex(connectionId: string): number {
    return this.getOrCreateState(connectionId).nextEventIndex;
  }

  publish(payload: ConnectedObjectInvocationPayload): void {
    const state = this.getOrCreateState(payload.connection_id);
    const event: ConnectedObjectInvocationEvent = {
      eventIndex: state.nextEventIndex,
      payload,
    };
    state.nextEventIndex += 1;

    state.retainedEvents.push(event);
    while (state.retainedEvents.length > MAX_RETAINED_EVENTS) {
      state.retainedEvents.shift();
    }

    state.subscribers.forEach((subscriber) => subscriber(event));
  }

  subscribe(
    connectionId: string,
    fromEventIndex: number,
    onEvent: (event: ConnectedObjectInvocationEvent) => void,
  ): () => void {
    const state = this.getOrCreateState(connectionId);

    for (const event of state.retainedEvents) {
      if (event.eventIndex >= fromEventIndex) {
        onEvent(event);
      }
    }

    state.subscribers.add(onEvent);
    return () => {
      state.subscribers.delete(onEvent);
    };
  }

  private getOrCreateState(connectionId: string): UserInvocationStreamState {
    const existing = this.connectionStates.get(connectionId);
    if (existing) {
      return existing;
    }

    const created: UserInvocationStreamState = {
      nextEventIndex: 0,
      retainedEvents: [],
      subscribers: new Set(),
    };
    this.connectionStates.set(connectionId, created);
    return created;
  }
}
