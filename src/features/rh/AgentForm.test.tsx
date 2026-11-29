import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Grade, Service } from '@/types/db';

const rpc = vi.fn().mockResolvedValue({ data: 'agent-1', error: null });
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));
vi.mock('@/auth/AuthProvider', () => ({ useAuth: () => ({ can: () => true }) }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => () => undefined }));
// <dialog> n'est pas implémenté par jsdom
HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
const { AgentForm } = await import('./AgentForm');

const grades: Grade[] = [{ id: 'g1', name: 'Préfet', service_id: null, rank: 4950, active: true }];
const services: Service[] = [{ id: 's1', code: 'direction', name: 'Direction', description: null, active: true, sort_order: 0 }];

describe('Formulaire « Nouvel agent »', () => {
  beforeEach(() => rpc.mockClear());

  it('enregistre nom, prénom, naissance, téléphone, adresse, e-mail et identifiant Discord', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<AgentForm grades={grades} services={services} agents={[]} onClose={() => undefined} onSaved={onSaved} />);
    await user.type(screen.getByLabelText(/^Nom/), 'Kader');
    await user.type(screen.getByLabelText(/^Prénom/), 'Amine');
    await user.type(screen.getByLabelText(/Date de naissance/), '1999-12-10');
    await user.type(screen.getByLabelText(/Identifiant Discord/), '1416313787165704222');
    await user.type(screen.getByLabelText(/Téléphone/), '06 12 34 56 78');
    await user.type(screen.getByLabelText(/Adresse e-mail/), 'amine@exemple.fr');
    await user.type(screen.getByLabelText(/^Adresse$/), '12 rue de Rivoli, Paris');
    await user.selectOptions(screen.getByLabelText('Grade'), 'g1');
    await user.click(screen.getByRole('button', { name: 'Enregistrer l’agent' }));

    expect(rpc).toHaveBeenCalledWith('rh_agent_save', expect.objectContaining({
      p_id: null, p_grant_access: true, p_reason: null,
      p_data: expect.objectContaining({ last_name: 'Kader', first_name: 'Amine', birth_date: '1999-12-10', discord_id: '1416313787165704222',
        phone: '06 12 34 56 78', email: 'amine@exemple.fr', address: '12 rue de Rivoli, Paris', grade_id: 'g1' }),
    }));
    expect(onSaved).toHaveBeenCalledWith('agent-1');
  });

  it('bloque l’envoi si l’identifiant Discord est un pseudonyme', async () => {
    const user = userEvent.setup();
    render(<AgentForm grades={grades} services={services} agents={[]} onClose={() => undefined} onSaved={() => undefined} />);
    await user.type(screen.getByLabelText(/^Nom/), 'Kader');
    await user.type(screen.getByLabelText(/^Prénom/), 'Amine');
    await user.type(screen.getByLabelText(/Identifiant Discord/), 'amine#1234');
    await user.click(screen.getByRole('button', { name: 'Enregistrer l’agent' }));
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.getByText(/Identifiant numérique Discord attendu/)).toBeInTheDocument();
  });
});
