import React from 'react';
import { createRoot } from 'react-dom/client';
import { Agentation } from 'agentation';

const root = document.getElementById('agentation-root');
if (root) {
  createRoot(root).render(<Agentation />);
}
