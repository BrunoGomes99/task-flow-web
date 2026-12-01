import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
  type TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { API_BASE_URL } from '@core/api/api-base-url';
import { SKIP_ERROR_TOAST } from '@core/notifications/skip-error-toast';

import type { Task, TaskInput } from '../models/task';
import { TasksApi, type TaskListQuery, type TaskPage, type TaskRequestOptions } from './tasks-api';

describe('TasksApi', () => {
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
  });

  describe('with the development base URL', () => {
    let api: TasksApi;
    let httpMock: HttpTestingController;

    beforeEach(() => {
      ({ api, httpMock } = setup(''));
    });

    it('requests one page of one status with pageSize 20', () => {
      let result: TaskPage | undefined;

      api
        .list({ status: 'inProgress', page: 2, title: '', description: '', order: 'asc' })
        .subscribe((value) => {
          result = value;
        });

      const request = expectList(httpMock);
      expect(request.request.params.get('pageNumber')).toBe('2');
      expect(request.request.params.get('status')).toBe('inProgress');
      expect(request.request.params.get('dueDateOrder')).toBe('ascending');
      expect(request.request.params.keys()).toEqual([
        'pageNumber',
        'pageSize',
        'status',
        'dueDateOrder',
      ]);

      request.flush({
        items: [
          {
            id: 'task-1',
            title: 'Pagar boleto',
            description: null,
            status: 'inProgress',
            dueDate: '2026-11-21T02:59:59.000Z',
            createdAt: '2026-11-18T12:00:00.000Z',
            updatedAt: '2026-11-19T12:00:00.000Z',
          },
        ],
        pageNumber: 2,
        pageSize: 20,
        totalCount: 21,
      });

      expect(result).toEqual({
        items: [
          {
            id: 'task-1',
            title: 'Pagar boleto',
            description: '',
            status: 'inProgress',
            dueAt: new Date('2026-11-21T02:59:59.000Z'),
            createdAt: new Date('2026-11-18T12:00:00.000Z'),
            updatedAt: new Date('2026-11-19T12:00:00.000Z'),
          },
        ],
        totalCount: 21,
        pageNumber: 2,
      });
    });

    it('omits empty text filters and sends descending order', () => {
      api.list(query({ title: 'pagar', description: '', order: 'desc' })).subscribe();

      const request = expectList(httpMock);
      expect(request.request.params.get('titleContains')).toBe('pagar');
      expect(request.request.params.has('descriptionContains')).toBe(false);
      expect(request.request.params.get('dueDateOrder')).toBe('descending');

      request.flush(emptyPage());
    });

    it('sends descriptionContains when the title filter is empty', () => {
      api.list(query({ title: '', description: 'boleto', status: 'completed' })).subscribe();

      const request = expectList(httpMock);
      expect(request.request.params.has('titleContains')).toBe(false);
      expect(request.request.params.get('descriptionContains')).toBe('boleto');
      expect(request.request.params.get('status')).toBe('completed');

      request.flush(emptyPage());
    });

    it('sends both text filters when both have text', () => {
      api.list(query({ title: 'pagar', description: 'boleto' })).subscribe();

      const request = expectList(httpMock);
      expect(request.request.params.get('titleContains')).toBe('pagar');
      expect(request.request.params.get('descriptionContains')).toBe('boleto');

      request.flush(emptyPage());
    });
  });

  describe('with a production base URL', () => {
    let api: TasksApi;
    let httpMock: HttpTestingController;

    beforeEach(() => {
      ({ api, httpMock } = setup('https://api.taskflow.example'));
    });

    it('prefixes the tasks path with API_BASE_URL', () => {
      api.list(query()).subscribe();

      const request = httpMock.expectOne(
        (req) => req.method === 'GET' && req.url === 'https://api.taskflow.example/api/tasks',
      );
      expect(request.request.params.get('pageSize')).toBe('20');

      request.flush(emptyPage());
    });

    it('prefixes get, create, update, delete and status with API_BASE_URL', () => {
      const input = taskInput();

      api.getById('task-1').subscribe();
      api.create(input).subscribe();
      api.update('task-1', input).subscribe();
      api.delete('task-1').subscribe();
      api.updateStatus('task-1', 'completed').subscribe();

      httpMock
        .expectOne(
          (req) =>
            req.method === 'GET' && req.url === 'https://api.taskflow.example/api/tasks/task-1',
        )
        .flush(taskDto());
      httpMock
        .expectOne(
          (req) => req.method === 'POST' && req.url === 'https://api.taskflow.example/api/tasks',
        )
        .flush({ id: 'task-9' }, { status: 201, statusText: 'Created' });
      httpMock
        .expectOne(
          (req) =>
            req.method === 'PUT' && req.url === 'https://api.taskflow.example/api/tasks/task-1',
        )
        .flush(null, { status: 204, statusText: 'No Content' });
      httpMock
        .expectOne(
          (req) =>
            req.method === 'DELETE' && req.url === 'https://api.taskflow.example/api/tasks/task-1',
        )
        .flush(null, { status: 204, statusText: 'No Content' });
      httpMock
        .expectOne(
          (req) =>
            req.method === 'PATCH' &&
            req.url === 'https://api.taskflow.example/api/tasks/task-1/status',
        )
        .flush(null, { status: 204, statusText: 'No Content' });
    });
  });

  describe('get, create, update and delete', () => {
    let api: TasksApi;
    let httpMock: HttpTestingController;

    beforeEach(() => {
      ({ api, httpMock } = setup(''));
    });

    it('gets one task and maps the body', () => {
      let result: Task | undefined;

      api.getById('task-1').subscribe((value) => {
        result = value;
      });

      const request = httpMock.expectOne('/api/tasks/task-1');
      expect(request.request.method).toBe('GET');
      expect(request.request.context.get(SKIP_ERROR_TOAST)).toBe(false);

      request.flush(taskDto());

      expect(result).toEqual({
        id: 'task-1',
        title: 'Pagar boleto',
        description: 'Conta de luz',
        status: 'pending',
        dueAt: new Date('2026-11-21T02:59:59.000Z'),
        createdAt: new Date('2026-11-18T12:00:00.000Z'),
        updatedAt: new Date('2026-11-19T12:00:00.000Z'),
      });
    });

    it('posts the full body and returns the created id', () => {
      let id: string | undefined;
      const input = taskInput({ title: '  Pagar boleto  ', description: '   ' });

      api.create(input).subscribe((value) => {
        id = value;
      });

      const request = httpMock.expectOne('/api/tasks');
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({
        title: 'Pagar boleto',
        description: '',
        dueDate: input.dueAt?.toISOString(),
      });

      request.flush({ id: 'task-9' }, { status: 201, statusText: 'Created' });

      expect(id).toBe('task-9');
    });

    it('puts title, description and dueDate and completes with no content', () => {
      let emitted: unknown = 'pending';
      const input = taskInput({ description: '', dueAt: null });

      api.update('task-1', input).subscribe((value) => {
        emitted = value;
      });

      const request = httpMock.expectOne('/api/tasks/task-1');
      expect(request.request.method).toBe('PUT');
      expect(request.request.body).toEqual({
        title: 'Pagar boleto',
        description: '',
        dueDate: null,
      });

      request.flush(null, { status: 204, statusText: 'No Content' });

      expect(emitted).toBeUndefined();
    });

    it('patches the status and completes with no content', () => {
      let emitted: unknown = 'pending';

      api.updateStatus('task-1', 'inProgress').subscribe((value) => {
        emitted = value;
      });

      const request = httpMock.expectOne('/api/tasks/task-1/status');
      expect(request.request.method).toBe('PATCH');
      expect(request.request.body).toEqual({ status: 'inProgress' });
      expect(request.request.context.get(SKIP_ERROR_TOAST)).toBe(false);

      request.flush(null, { status: 204, statusText: 'No Content' });

      expect(emitted).toBeUndefined();
    });

    it('deletes the task and completes with no content', () => {
      let emitted: unknown = 'pending';

      api.delete('task-1').subscribe((value) => {
        emitted = value;
      });

      const request = httpMock.expectOne('/api/tasks/task-1');
      expect(request.request.method).toBe('DELETE');
      expect(request.request.body).toBeNull();

      request.flush(null, { status: 204, statusText: 'No Content' });

      expect(emitted).toBeUndefined();
    });

    it('sets SKIP_ERROR_TOAST when the caller shows its own message', () => {
      const input = taskInput();
      const calls: { run: (options: TaskRequestOptions) => void; method: string; url: string }[] = [
        {
          run: (options) => api.getById('task-1', options).subscribe(),
          method: 'GET',
          url: '/api/tasks/task-1',
        },
        {
          run: (options) => api.create(input, options).subscribe(),
          method: 'POST',
          url: '/api/tasks',
        },
        {
          run: (options) => api.update('task-1', input, options).subscribe(),
          method: 'PUT',
          url: '/api/tasks/task-1',
        },
        {
          run: (options) => api.delete('task-1', options).subscribe(),
          method: 'DELETE',
          url: '/api/tasks/task-1',
        },
        {
          run: (options) => api.updateStatus('task-1', 'completed', options).subscribe(),
          method: 'PATCH',
          url: '/api/tasks/task-1/status',
        },
      ];

      for (const call of calls) {
        call.run({ skipErrorToast: true });

        const request = httpMock.expectOne(
          (req) => req.method === call.method && req.url === call.url,
        );
        expect(request.request.context.get(SKIP_ERROR_TOAST)).toBe(true);
        flushOk(request, call.method);
      }
    });
  });
});

function query(overrides: Partial<TaskListQuery> = {}): TaskListQuery {
  return {
    status: 'pending',
    page: 1,
    title: '',
    description: '',
    order: 'asc',
    ...overrides,
  };
}

function emptyPage() {
  return { items: [], pageNumber: 1, pageSize: 20, totalCount: 0 };
}

function expectList(httpMock: HttpTestingController): TestRequest {
  const request = httpMock.expectOne((req) => req.method === 'GET' && req.url === '/api/tasks');
  expect(request.request.params.get('pageSize')).toBe('20');
  return request;
}

function taskInput(overrides: Partial<TaskInput> = {}): TaskInput {
  return {
    title: 'Pagar boleto',
    description: 'Conta de luz',
    dueAt: new Date('2026-11-21T02:59:59.000Z'),
    ...overrides,
  };
}

function taskDto() {
  return {
    id: 'task-1',
    title: 'Pagar boleto',
    description: 'Conta de luz',
    status: 'pending' as const,
    dueDate: '2026-11-21T02:59:59.000Z',
    createdAt: '2026-11-18T12:00:00.000Z',
    updatedAt: '2026-11-19T12:00:00.000Z',
  };
}

function flushOk(request: TestRequest, method: string): void {
  if (method === 'POST') {
    request.flush({ id: 'task-9' }, { status: 201, statusText: 'Created' });
    return;
  }

  if (method === 'PUT' || method === 'DELETE' || method === 'PATCH') {
    request.flush(null, { status: 204, statusText: 'No Content' });
    return;
  }

  request.flush(taskDto());
}

function setup(apiBaseUrl: string): { api: TasksApi; httpMock: HttpTestingController } {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: API_BASE_URL, useValue: apiBaseUrl },
    ],
  });

  return {
    api: TestBed.inject(TasksApi),
    httpMock: TestBed.inject(HttpTestingController),
  };
}
