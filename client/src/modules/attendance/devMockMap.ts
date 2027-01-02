import type { LiveMapRow, LiveRow } from './live.api';
import type { PinPerson } from './components/MapPeoplePin';
import { MAP_STATES } from './mapPlaces';

interface MockSpec {
  id: string;
  employeeId: string;
  name: string;
  team: string;
  siteName: string;
  lat: number;
  lng: number;
  state: 'on_site' | 'punched_in' | 'break';
}

const MOCK_SPECS: MockSpec[] = [
  // Close-together North Bengaluru sites to test clustering + focus/fade
  { id: '__dev_mock_1', employeeId: 'DEV01', name: 'Aarav Mehta (Mock)', team: 'Sharan', siteName: 'Goyal Hennur', lat: 13.0468, lng: 77.6382, state: 'on_site' },
  { id: '__dev_mock_2', employeeId: 'DEV02', name: 'Rohan Nair (Mock)', team: 'Sharan', siteName: 'Goyal Hennur', lat: 13.0472, lng: 77.6386, state: 'on_site' },
  { id: '__dev_mock_3', employeeId: 'DEV03', name: 'Vikram Rao (Mock)', team: 'Azam', siteName: 'Sobha City', lat: 13.0504, lng: 77.6355, state: 'on_site' },
  { id: '__dev_mock_4', employeeId: 'DEV04', name: 'Kiran Gowda (Mock)', team: 'Azam', siteName: 'Sobha City', lat: 13.0509, lng: 77.6359, state: 'break' },
  { id: '__dev_mock_5', employeeId: 'DEV05', name: 'Neha Verma (Mock)', team: 'Azam', siteName: 'Sobha City', lat: 13.0501, lng: 77.6351, state: 'on_site' },
  { id: '__dev_mock_6', employeeId: 'DEV06', name: 'Siddharth Joshi (Mock)', team: 'Syed', siteName: 'Ranka Ankura', lat: 13.0558, lng: 77.6312, state: 'on_site' },
  { id: '__dev_mock_7', employeeId: 'DEV07', name: 'Pooja Shetty (Mock)', team: 'Syed', siteName: 'Ranka Ankura', lat: 13.0562, lng: 77.6315, state: 'on_site' },
  // Same named site spread ~350m apart to test SAME_NAMED_SITE_M merging
  { id: '__dev_mock_8', employeeId: 'DEV08', name: 'Karthik Reddy (Mock)', team: 'Sharan', siteName: 'Sobha Parq City', lat: 13.0715, lng: 77.6432, state: 'on_site' },
  { id: '__dev_mock_9', employeeId: 'DEV09', name: 'Manish Kulkarni (Mock)', team: 'Sharan', siteName: 'Sobha Parq City', lat: 13.0738, lng: 77.6455, state: 'on_site' },
  // Separate site further north
  { id: '__dev_mock_10', employeeId: 'DEV10', name: 'Divya Iyer (Mock)', team: 'Syed', siteName: 'Purva Horizon', lat: 13.0950, lng: 77.6210, state: 'on_site' },
];

export function devMockBoardRows(nowIso: string): LiveRow[] {
  return MOCK_SPECS.map((m) => ({
    user: {
      id: m.id,
      employeeId: m.employeeId,
      name: m.name,
      department: 'Sales',
      team: m.team,
      photoUrl: null,
    },
    office: 'BENGALURU',
    sourceSetting: 'CRM',
    hasEmployeeRecord: true,
    source: 'CRM',
    recordSource: 'CRM',
    state: m.state === 'break' ? 'ON_BREAK' : 'ON_SITE',
    status: 'PRESENT',
    isLate: false,
    firstIn: nowIso,
    lastOut: null,
    workedMinutes: 120,
    sessions: 1,
    openSession: { kind: 'site', siteName: m.siteName, inAt: nowIso },
    openBreak: m.state === 'break' ? { type: 'Lunch', startAt: nowIso, capMinutes: 45 } : null,
    breaksOverCap: 0,
    outsideFence: false,
    autoClosed: false,
    flags: { open: 0, total: 0 },
    leaveType: null,
    cutoffLabel: '09:35 AM',
  }));
}

export function devMockMapRows(nowIso: string): LiveMapRow[] {
  return MOCK_SPECS.map((m) => ({
    user: {
      id: m.id,
      employeeId: m.employeeId,
      name: m.name,
      department: 'Sales',
      team: m.team,
      photoUrl: null,
    },
    inCrm: true,
    state: m.state,
    siteName: m.siteName,
    breakType: m.state === 'break' ? 'Lunch' : null,
    last: { latitude: m.lat, longitude: m.lng, accuracy: 12, battery: 82, at: nowIso },
  }));
}

export function devMockDashboardPlaces(): Array<{ person: PinPerson; lat: number; lng: number; siteName: string }> {
  return MOCK_SPECS.map((m) => ({
    person: {
      id: m.id,
      name: m.name,
      sources: [],
      color: (MAP_STATES[m.state] ?? MAP_STATES.on_site).color,
      faded: false,
    },
    lat: m.lat,
    lng: m.lng,
    siteName: m.siteName,
  }));
}
