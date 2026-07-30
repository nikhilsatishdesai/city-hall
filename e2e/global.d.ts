import type { CityHallTestApi } from '../src/state/test-bridge';

declare global {
  interface Window {
    __cityHall?: CityHallTestApi;
  }
}

export {};
