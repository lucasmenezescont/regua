import type { CategoryPriority, CategoryType } from '../types/database';

export interface DefaultCategorySeed {
  name: string;
  type: CategoryType;
  class_name: string;
  priority: CategoryPriority | null;
  color: string;
}

export const DEFAULT_CATEGORIES: DefaultCategorySeed[] = [
  // Receitas (sem prioridade, conforme regra do app)
  {
    name: 'Trabalho Assalariado',
    type: 'income',
    class_name: 'Serviços Prestados',
    priority: null,
    color: '#2dd4bf',
  },
  {
    name: 'Serviços Autônomos',
    type: 'income',
    class_name: 'Serviços Prestados',
    priority: null,
    color: '#14b8a6',
  },
  {
    name: 'Rendimento de Aplicações',
    type: 'income',
    class_name: 'Rendimentos',
    priority: null,
    color: '#34d399',
  },
  {
    name: 'Outras Receitas',
    type: 'income',
    class_name: 'Outros Rendimentos',
    priority: null,
    color: '#6ee7b7',
  },

  // Despesas
  {
    name: 'Aluguel / Financiamento',
    type: 'expense',
    class_name: 'Moradia',
    priority: 'essential',
    color: '#8b5cf6',
  },
  {
    name: 'Condomínio',
    type: 'expense',
    class_name: 'Moradia',
    priority: 'essential',
    color: '#a78bfa',
  },
  {
    name: 'Reparos na Moradia',
    type: 'expense',
    class_name: 'Moradia',
    priority: 'important',
    color: '#6d28d9',
  },
  {
    name: 'Energia Elétrica',
    type: 'expense',
    class_name: 'Serviços Essenciais',
    priority: 'essential',
    color: '#eab308',
  },
  {
    name: 'Água e Esgoto',
    type: 'expense',
    class_name: 'Serviços Essenciais',
    priority: 'essential',
    color: '#0284c7',
  },
  {
    name: 'Gás',
    type: 'expense',
    class_name: 'Serviços Essenciais',
    priority: 'essential',
    color: '#ca8a04',
  },
  {
    name: 'Internet Residencial',
    type: 'expense',
    class_name: 'Serviços Essenciais',
    priority: 'important',
    color: '#2563eb',
  },
  {
    name: 'Telefonia Móvel',
    type: 'expense',
    class_name: 'Serviços Essenciais',
    priority: 'important',
    color: '#3b82f6',
  },
  {
    name: 'Supermercado / Mercearia',
    type: 'expense',
    class_name: 'Alimentação',
    priority: 'essential',
    color: '#10b981',
  },
  {
    name: 'Lanches e Refeições',
    type: 'expense',
    class_name: 'Alimentação',
    priority: 'adjustable',
    color: '#34d399',
  },
  {
    name: 'Plano de Saúde / Odontológico',
    type: 'expense',
    class_name: 'Saúde',
    priority: 'important',
    color: '#0f766e',
  },
  {
    name: 'Medicamentos',
    type: 'expense',
    class_name: 'Saúde',
    priority: 'essential',
    color: '#0d9488',
  },
  {
    name: 'Consultas / Exames',
    type: 'expense',
    class_name: 'Saúde',
    priority: 'important',
    color: '#2dd4bf',
  },
  {
    name: 'Atividade Física',
    type: 'expense',
    class_name: 'Saúde',
    priority: 'adjustable',
    color: '#14b8a6',
  },
  {
    name: 'Transporte Público',
    type: 'expense',
    class_name: 'Transporte',
    priority: 'essential',
    color: '#fb923c',
  },
  {
    name: 'Combustível / Estacionamento',
    type: 'expense',
    class_name: 'Transporte',
    priority: 'important',
    color: '#fdba74',
  },
  {
    name: 'Transporte Privado',
    type: 'expense',
    class_name: 'Transporte',
    priority: 'adjustable',
    color: '#c2410c',
  },
  {
    name: 'Assinaturas Digitais',
    type: 'expense',
    class_name: 'Lazer',
    priority: 'adjustable',
    color: '#38bdf8',
  },
  {
    name: 'Lazer e Vida Social',
    type: 'expense',
    class_name: 'Lazer',
    priority: 'adjustable',
    color: '#0ea5e9',
  },
  {
    name: 'Vestuário',
    type: 'expense',
    class_name: 'Consumo',
    priority: 'adjustable',
    color: '#f472b6',
  },
  {
    name: 'Higiene e Cuidados Pessoais',
    type: 'expense',
    class_name: 'Consumo',
    priority: 'adjustable',
    color: '#db2777',
  },
  {
    name: 'Compras Online Não Essenciais',
    type: 'expense',
    class_name: 'Consumo',
    priority: 'superfluous',
    color: '#ec4899',
  },
  {
    name: 'Impostos e Contribuições',
    type: 'expense',
    class_name: 'Obrigações Financeiras',
    priority: 'essential',
    color: '#b91c1c',
  },
  {
    name: 'Juros, Encargos e Taxas Bancárias',
    type: 'expense',
    class_name: 'Obrigações Financeiras',
    priority: 'critical',
    color: '#dc2626',
  },
  {
    name: 'Cursos / Capacitação Extra',
    type: 'expense',
    class_name: 'Educação',
    priority: 'important',
    color: '#818cf8',
  },
  {
    name: 'Presentes',
    type: 'expense',
    class_name: 'Social',
    priority: 'adjustable',
    color: '#e879f9',
  },
  {
    name: 'Diversos (uso restrito)',
    type: 'expense',
    class_name: 'Outros',
    priority: 'superfluous',
    color: '#94a3b8',
  },
];