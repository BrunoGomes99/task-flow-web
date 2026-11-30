import { Routes } from '@angular/router';

import { BoardStore } from './data-access/board-store';
import { TaskDeletion } from './data-access/task-deletion';

export const tasksRoutes: Routes = [
  {
    path: '',
    loadComponent: () => import('./pages/board-page/board-page').then((m) => m.BoardPage),
    providers: [BoardStore, TaskDeletion],
    children: [
      {
        path: 'new',
        loadComponent: () =>
          import('./pages/task-dialog-page/task-dialog-page').then((m) => m.TaskDialogPage),
      },
      {
        path: ':id',
        loadComponent: () =>
          import('./pages/task-dialog-page/task-dialog-page').then((m) => m.TaskDialogPage),
      },
    ],
  },
];
