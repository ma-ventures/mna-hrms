import type { UserRole } from './types';

export interface DemoAccount {
  employeeId: string;
  personName: string;
  email: string;
  password: string;
}

/**
 * Seeded accounts for local development only.
 * The whole object sits behind `import.meta.env.DEV`, which Vite replaces with
 * `false` in a production build, so none of these values are shipped to users.
 */
export const DEMO_ACCOUNTS: Record<UserRole, DemoAccount> | null = import.meta.env.DEV
  ? {
      SUPER_ADMIN: {
        employeeId: 'EMP-001',
        personName: 'Mark Anthony (Managing Director)',
        email: 'superadmin@markanthony.in',
        password: 'SuperAdmin@123',
      },
      HR_ADMIN: {
        employeeId: 'EMP-002',
        personName: 'Ananya Sharma (HR Manager)',
        email: 'hr@markanthony.in',
        password: 'HrAdmin@123',
      },
      HR_COORDINATOR: {
        employeeId: 'EMP-003',
        personName: 'Vikram Nair (HR Coordinator)',
        email: 'hr.coord@markanthony.in',
        password: 'HrCoord@123',
      },
      TEAM_LEADER: {
        employeeId: 'EMP-004',
        personName: 'Dhinesh Kumar (Sales Team Leader)',
        email: 'tl.dhinesh@markanthony.in',
        password: 'TeamLead@123',
      },
      EMPLOYEE: {
        employeeId: 'EMP-005',
        personName: 'Priya Menon (Senior Sales Executive)',
        email: 'priya.sales@markanthony.in',
        password: 'Employee@123',
      },
    }
  : null;
