import { HttpClient, HttpContext, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';

import { API_BASE_URL } from '@core/api/api-base-url';
import type { CreateTaskResult, PagedTaskDto, TaskDto } from '@core/api/api-models';
import { SKIP_ERROR_TOAST } from '@core/notifications/skip-error-toast';

import type { Task, TaskInput, TaskStatus } from '../models/task';
import { toCreatedTaskId, toTask, toTaskPage, toTaskRequest, type TaskPage } from './task-mappers';

export type { TaskPage };

export interface TaskRequestOptions {
  readonly skipErrorToast?: boolean;
}

// The API rejects pageSize above 20.
const PAGE_SIZE = 20;

export interface TaskListQuery {
  readonly status: TaskStatus;
  readonly page: number;
  readonly title: string;
  readonly description: string;
  readonly order: 'asc' | 'desc';
}

@Injectable({ providedIn: 'root' })
export class TasksApi {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = inject(API_BASE_URL);

  // One column per request. The visible-column filter only decides which calls run (ADR 0003).
  list(query: TaskListQuery): Observable<TaskPage> {
    let params = new HttpParams()
      .set('pageNumber', query.page)
      .set('pageSize', PAGE_SIZE)
      .set('status', query.status)
      .set('dueDateOrder', toDueDateOrder(query.order));

    if (query.title.length > 0) {
      params = params.set('titleContains', query.title);
    }

    if (query.description.length > 0) {
      params = params.set('descriptionContains', query.description);
    }

    return this.http.get<PagedTaskDto>(this.url('/api/tasks'), { params }).pipe(map(toTaskPage));
  }

  getById(id: string, options?: TaskRequestOptions): Observable<Task> {
    return this.http
      .get<TaskDto>(this.url(`/api/tasks/${id}`), this.requestOptions(options))
      .pipe(map(toTask));
  }

  create(input: TaskInput, options?: TaskRequestOptions): Observable<string> {
    return this.http
      .post<CreateTaskResult>(
        this.url('/api/tasks'),
        toTaskRequest(input),
        this.requestOptions(options),
      )
      .pipe(map(toCreatedTaskId));
  }

  update(id: string, input: TaskInput, options?: TaskRequestOptions): Observable<void> {
    return this.http
      .put(this.url(`/api/tasks/${id}`), toTaskRequest(input), this.requestOptions(options))
      .pipe(map((): void => undefined));
  }

  delete(id: string, options?: TaskRequestOptions): Observable<void> {
    return this.http
      .delete(this.url(`/api/tasks/${id}`), this.requestOptions(options))
      .pipe(map((): void => undefined));
  }

  updateStatus(id: string, status: TaskStatus, options?: TaskRequestOptions): Observable<void> {
    return this.http
      .patch(this.url(`/api/tasks/${id}/status`), { status }, this.requestOptions(options))
      .pipe(map((): void => undefined));
  }

  private requestOptions(options?: TaskRequestOptions): { context: HttpContext } {
    return {
      context: new HttpContext().set(SKIP_ERROR_TOAST, options?.skipErrorToast === true),
    };
  }

  private url(path: string): string {
    return `${this.baseUrl}${path}`;
  }
}

function toDueDateOrder(order: TaskListQuery['order']): 'ascending' | 'descending' {
  return order === 'asc' ? 'ascending' : 'descending';
}
