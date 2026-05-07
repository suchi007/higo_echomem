import { Injectable } from '@nestjs/common';

interface EmbeddedToolInvocationPayload {
  session_id: string;
  context_path: string;
  seq: number;
  sub_seq: number;
  call_id: string;
  tool_name: string;
  args: unknown;
}

interface EmbeddedToolInvocationEvent {
  eventIndex: number;
  payload: EmbeddedToolInvocationPayload;
}

interface SessionStreamState {
  nextEventIndex: number;
  retainedEvents: EmbeddedToolInvocationEvent[];
  subscribers: Set<(event: EmbeddedToolInvocationEvent) => void>;
}

const MAX_RETAINED_EVENTS = 1000;

@Injectable()
export class EmbeddedToolInvocationHubService {
  private readonly sessionStates = new Map<string, SessionStreamState>();

  getNextEventIndex(sessionId: string): number {
    return this.getOrCreateState(sessionId).nextEventIndex;
  }

  publish(payload: EmbeddedToolInvocationPayload): void {
    const state = this.getOrCreateState(payload.session_id);
    const event: EmbeddedToolInvocationEvent = {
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
    sessionId: string,
    fromEventIndex: number,
    onEvent: (event: EmbeddedToolInvocationEvent) => void,
  ): () => void {
    const state = this.getOrCreateState(sessionId);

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

  async *stream(sessionId: string, fromEventIndex: number): AsyncGenerator<EmbeddedToolInvocationEvent> {
    const queue: EmbeddedToolInvocationEvent[] = [];
    let resolveNext: ((event: EmbeddedToolInvocationEvent | null) => void) | null = null;

    const unsubscribe = this.subscribe(sessionId, fromEventIndex, (event: EmbeddedToolInvocationEvent) => {
      if (resolveNext) {
        resolveNext(event);
        resolveNext = null;
      } else {
        queue.push(event);
      }
    });

    try {
      while (true) {
        if (queue.length > 0) {
          const next = queue.shift();
          if (next) {
            yield next;
          }
          continue;
        }

        const incoming = await new Promise<EmbeddedToolInvocationEvent | null>((resolve) => {
          resolveNext = resolve;
        });

        if (incoming) {
          yield incoming;
        }
      }
    } finally {
      unsubscribe();
    }
  }

  private getOrCreateState(sessionId: string): SessionStreamState {
    const existing = this.sessionStates.get(sessionId);
    if (existing) {
      return existing;
    }

    const created: SessionStreamState = {
      nextEventIndex: 0,
      retainedEvents: [],
      subscribers: new Set(),
    };
    this.sessionStates.set(sessionId, created);
    return created;
  }
}
