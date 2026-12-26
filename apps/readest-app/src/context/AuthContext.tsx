'use client';

import type { ReactNode } from 'react';

export const AuthProvider = ({ children }: { children: ReactNode }) => children;

const session = {
  token: null,
  user: null,
  login: () => {},
  logout: () => {},
  refresh: async () => false,
};

export const useAuth = () => session;
