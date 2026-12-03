---
name: weather-dashboard-ui
description: Sistema de design e grade de cores semântica para dashboards e interfaces web de estações meteorológicas, focado em legibilidade de dados de sensores, gráficos em tempo real e alertas climáticos. Use sempre que criar ou alterar componentes, páginas, gráficos, mapas ou estilos CSS/Tailwind da interface web do projeto (pasta web/).
---

# weather-dashboard-ui

Sistema de design obrigatório para a interface web da estação meteorológica. Aplique estas regras **rigorosamente** em todo componente, página, gráfico, mapa ou estilo (CSS puro ou Tailwind) que você criar ou modificar.

## Quando usar

- Criar ou editar qualquer arquivo de interface em `web/` (HTML, CSS, JS, componentes).
- Criar gráficos (Chart.js ou outra biblioteca), legendas, badges, ícones de sensores ou camadas de mapa.
- Revisar uma tela existente: se ela fugir destas regras, ajuste-a para seguir o sistema.

## Fluxo de trabalho

1. **Tokens primeiro.** Antes de escrever qualquer componente, garanta que os tokens da seção 5 existem em `:root` (ou no `tailwind.config`). Se já existirem, reutilize-os.
2. **Nunca use cor literal em componentes.** Todo `color`, `background`, `border-color`, `fill`, `stroke` e cor de dataset de gráfico vem de um token (`var(--...)` ou classe Tailwind mapeada). Nos gráficos em JS, leia os tokens com `getComputedStyle(document.documentElement).getPropertyValue('--token')`.
3. **Escolha a cor pelo significado do dado** (seção 3), não por estética.
4. **Verifique contraste e hierarquia** com o checklist da seção 7 antes de concluir.

## 1. Paleta base: Dark Mode (padrão)

| Papel | Token | Valor |
|---|---|---|
| Fundo principal | `--bg-primary` | `#0F172A` (azul-marinho profundo) |
| Superfícies e cards de sensores | `--bg-surface` | `#1E293B` (azul-ardósia médio) |
| Bordas e divisores sutis | `--border-subtle` | `#334155` |
| Texto principal (valores e títulos) | `--text-primary` | `#F8FAFC` (branco gelo) |
| Texto secundário (unidades e rótulos) | `--text-secondary` | `#94A3B8` (cinza-azulado suave) |

O dark mode é o padrão: ele deve funcionar sem nenhuma classe ou atributo extra.

## 2. Alternativa: Light Mode (uso externo e alta luminosidade)

| Papel | Token | Valor |
|---|---|---|
| Fundo principal | `--bg-primary` | `#F1F5F9` |
| Superfícies e cards | `--bg-surface` | `#FFFFFF` |
| Bordas e divisores | `--border-subtle` | `#E2E8F0` |
| Texto principal | `--text-primary` | `#0F172A` |
| Texto secundário | `--text-secondary` | `#475569` |

Ative o light mode com `[data-theme="light"]` no `<html>` (e, se fizer sentido, respeite `prefers-color-scheme: light`). Só os tokens de base mudam; os tokens semânticos continuam os mesmos.

## 3. Cores semânticas para dados meteorológicos

Uso **obrigatório** em ícones, badges, indicadores, marcadores de mapa e linhas de gráfico:

| Significado | Token | Valor |
|---|---|---|
| Temperatura quente / radiação solar | `--color-temp-hot` | `#F97316` (laranja vibrante) |
| Calor extremo / alerta crítico | `--color-critical` | `#EF4444` (ênfase forte: `--color-critical-strong` `#DC2626`) |
| Temperatura fria | `--color-temp-cold` | `#0EA5E9` (azul-celeste) |
| Precipitação (chuva) | `--color-rain` | `#3B82F6` (azul royal) |
| Umidade relativa / ponto de orvalho | `--color-humidity` | `#06B6D4` (ciano/turquesa) |
| Pressão atmosférica | `--color-pressure` | `#8B5CF6` (roxo suave) |
| Vento | `--color-wind` | `#14B8A6` (verde-água) |
| Qualidade do ar / condições ideais | `--color-air-good` | `#10B981` (verde esmeralda) |
| Alerta moderado / atenção | `--color-warning` | `#EAB308` (amarelo) |

Regras de escolha:

- **Uma grandeza, uma cor.** A mesma grandeza usa a mesma cor em todas as telas: card, ícone, linha do gráfico e legenda.
- **Temperatura:** use `--color-temp-hot` como cor da série. Use `--color-temp-cold` para valores frios, mínimas ou escalas de frio. Escalas contínuas vão de `--color-temp-cold` até `--color-temp-hot`, e `--color-critical` só aparece no limite de calor extremo.
- **Pressão e vento:** se os dois aparecem na mesma tela, pressão é roxo e vento é verde-água. Nunca troque.
- **Vários sensores da mesma grandeza** (por exemplo, três sensores de temperatura e a média): a média usa a cor semântica cheia, com traço mais grosso. Os sensores individuais usam a mesma cor com opacidade reduzida (40% a 60%) ou traço tracejado, nunca uma cor semântica de outra grandeza.

### Aplicação neste projeto (ESP32 + ENS160/AHT21 + BMP180 + DS18B20)

| Dado | Cor |
|---|---|
| Temperatura (AHT21, BMP180, DS18B20 e média) | `--color-temp-hot` (escala fria → quente quando for mapa de calor) |
| Umidade (AHT21) | `--color-humidity` |
| Pressão (BMP180) | `--color-pressure` |
| Qualidade do ar, índice ENS160 1–2 (Excelente/Bom) | `--color-air-good` |
| Qualidade do ar, índice 3 (Moderado) | `--color-warning` |
| Qualidade do ar, índice 4–5 (Ruim/Insalubre) | `--color-critical` (5 pode usar `--color-critical-strong`) |
| eCO₂ e TVOC (séries do gráfico) | `--color-air-good` na linha; a faixa de fundo fica amarela ou vermelha só quando o valor passar do limite |
| Bateria e sinal Wi-Fi | `--text-secondary` no estado normal; `--color-warning` para bateria baixa ou sinal fraco; `--color-critical` para crítico ou estação sem sinal |

## 4. Gráficos e visualizações

- **Gradiente de área obrigatório:** abaixo de toda linha, aplique um gradiente linear **vertical** da cor da série, de **20% de opacidade no topo a 0% na base**. No Chart.js, crie o gradiente com `ctx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom)` dentro de uma função `backgroundColor` *scriptable* (o `chartArea` só existe depois do primeiro layout) e use `fill: true`.
- Linhas com `tension` entre 0.3 e 0.4, sem pontos visíveis (`pointRadius: 0`) e com ponto só no hover.
- Grade, eixos e ticks usam `--border-subtle` e `--text-secondary`. Nunca deixe a grade competir com os dados.
- Tooltips em `--bg-surface` com borda `--border-subtle` e texto `--text-primary`.
- Legendas usam exatamente a cor da série.
- Em mapas, o mapa base deve ser neutro e escuro no dark mode (ou dessaturado no light) para os marcadores coloridos se destacarem.

## 5. Tokens: implementação de referência

### CSS (variáveis)

```css
:root {
  /* Base: dark mode (padrão) */
  --bg-primary: #0F172A;
  --bg-surface: #1E293B;
  --border-subtle: #334155;
  --text-primary: #F8FAFC;
  --text-secondary: #94A3B8;

  /* Semânticas: iguais nos dois temas */
  --color-temp-hot: #F97316;
  --color-temp-cold: #0EA5E9;
  --color-critical: #EF4444;
  --color-critical-strong: #DC2626;
  --color-rain: #3B82F6;
  --color-humidity: #06B6D4;
  --color-pressure: #8B5CF6;
  --color-wind: #14B8A6;
  --color-air-good: #10B981;
  --color-warning: #EAB308;
}

[data-theme="light"] {
  --bg-primary: #F1F5F9;
  --bg-surface: #FFFFFF;
  --border-subtle: #E2E8F0;
  --text-primary: #0F172A;
  --text-secondary: #475569;
}
```

### Tailwind (`tailwind.config.js`)

```js
theme: {
  extend: {
    colors: {
      bg:      { primary: 'var(--bg-primary)', surface: 'var(--bg-surface)' },
      border:  { subtle: 'var(--border-subtle)' },
      text:    { primary: 'var(--text-primary)', secondary: 'var(--text-secondary)' },
      temp:    { hot: 'var(--color-temp-hot)', cold: 'var(--color-temp-cold)' },
      critical:{ DEFAULT: 'var(--color-critical)', strong: 'var(--color-critical-strong)' },
      rain: 'var(--color-rain)',
      humidity: 'var(--color-humidity)',
      pressure: 'var(--color-pressure)',
      wind: 'var(--color-wind)',
      'air-good': 'var(--color-air-good)',
      warning: 'var(--color-warning)',
    },
  },
},
```

### Fundo tingido para badges e chips

Para fundos de badge, use a cor semântica com baixa opacidade sobre a superfície, mantendo o texto na cor cheia:

```css
.badge { color: var(--c); background: color-mix(in srgb, var(--c) 15%, transparent); }
```

## 6. Hierarquia visual e uso de alertas

- **Fundo neutro, dados coloridos.** Fundo, cards, cabeçalho, navegação e botões comuns usam só os tokens de base. Cores vibrantes ficam reservadas a **dados ativos, ícones de sensores e alertas**.
- **Nada de áreas grandes coloridas.** Cor semântica aparece em linhas, números de destaque, ícones, badges, bordas de destaque (até 4px) e marcadores. Nunca como fundo cheio de card ou de página.
- **Amarelo e vermelho são só para alerta.** `--color-warning` e `--color-critical` aparecem **apenas** quando há condição climática adversa ou um limite foi ultrapassado. Nunca use esses tons como decoração, cor de marca, botão comum ou série de gráfico "neutra".
- **Laranja não é alerta.** `--color-temp-hot` indica calor ou radiação, não perigo. Para perigo, use vermelho.
- **Alerta sempre com texto.** Todo indicador de alerta traz rótulo ou ícone além da cor (por exemplo, "Ruim", "Sem sinal"), para quem não distingue cores.
- **Dado sem leitura** (sensor offline ou valor ausente) usa `--text-secondary` com opacidade reduzida. Nunca reaproveite a última cor como se o dado estivesse ativo.

## 7. Contraste e acessibilidade (checklist)

Antes de concluir qualquer tela:

- [ ] Texto principal sobre fundo e superfície com contraste ≥ 4.5:1 (os pares de base deste sistema já atendem).
- [ ] Texto secundário usado só para rótulos, unidades e metadados, nunca para o valor principal de um sensor.
- [ ] Cor semântica usada como **texto** sobre `--bg-surface` só em tamanho ≥ 18px ou em negrito. No light mode, prefira usá-la em ícones, linhas e badges, porque amarelo, ciano e verde sobre branco não têm contraste suficiente para texto pequeno.
- [ ] Nenhuma cor literal (`#...`, `rgb(...)`) fora da definição dos tokens.
- [ ] Mesma grandeza com a mesma cor em card, gráfico, legenda e mapa.
- [ ] Amarelo e vermelho só aparecem em condição de alerta real.
- [ ] Gradiente vertical de 20% a 0% abaixo de todas as linhas de gráfico.
- [ ] Dark e light mode testados (alterne `data-theme` no `<html>`).
