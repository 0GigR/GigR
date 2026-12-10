import { describe, it, expect } from 'vitest'
import { extractPinsFromTask } from '@/hooks/useAgentMapSync'
import type { AgentTask } from '@/store/agentStore'

function makeTask(overrides: Partial<AgentTask>): AgentTask {
  return {
    id: 'task-1',
    user_id: 'user-1',
    command_text: 'find plumber near lekki',
    task_type: 'find_service',
    params: null,
    status: 'completed',
    result: null,
    created_at: new Date().toISOString(),
    updated_at: null,
    completed_at: new Date().toISOString(),
    logs: [],
    ...overrides,
  }
}

describe('extractPinsFromTask', () => {
  it('extracts both service_cards and job_cards with valid coordinates for map plotting', () => {
    const task = makeTask({
      logs: [
        {
          id: 'log-1',
          task_id: 'task-1',
          level: 'success',
          message: 'Found services',
          created_at: new Date().toISOString(),
          data: {
            render_type: 'service_cards',
            services: [
              { id: 'svc-1', title: 'Leak Repair', price: 15000, latitude: 6.4474, longitude: 3.4723, distance_km: 1.2 },
              { id: 'svc-zero', title: 'Null Island', price: 5000, latitude: 0, longitude: 0 },
            ],
          },
        },
        {
          id: 'log-2',
          task_id: 'task-1',
          level: 'success',
          message: 'Found jobs',
          created_at: new Date().toISOString(),
          data: {
            render_type: 'job_cards',
            jobs: [
              { id: 'job-1', title: 'Install Tap', price: 9000, latitude: 6.45, longitude: 3.48 },
            ],
          },
        },
      ],
    })

    const pins = extractPinsFromTask(task)
    expect(pins).toHaveLength(2)
    expect(pins[0]).toMatchObject({ id: 'svc-1', kind: 'service', latitude: 6.4474, longitude: 3.4723 })
    expect(pins[1]).toMatchObject({ id: 'job-1', kind: 'job', latitude: 6.45, longitude: 3.48 })
  })

  it('deduplicates pins shared between task logs and task result', () => {
    const task = makeTask({
      logs: [
        {
          id: 'log-1',
          task_id: 'task-1',
          level: 'success',
          message: 'Found',
          created_at: new Date().toISOString(),
          data: {
            render_type: 'service_cards',
            services: [{ id: 'svc-1', title: 'AC Repair', price: 18000, latitude: 6.44, longitude: 3.47 }],
          },
        },
      ],
      result: {
        services: [{ id: 'svc-1', title: 'AC Repair', price: 18000, latitude: 6.44, longitude: 3.47 }],
      },
    })

    const pins = extractPinsFromTask(task)
    expect(pins).toHaveLength(1)
  })
})
