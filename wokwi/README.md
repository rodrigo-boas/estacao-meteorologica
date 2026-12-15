# Simulação no Wokwi

Firmware do **Módulo 01** (Queimadinha, Feira de Santana - BA) em **C++** (framework Arduino para **ESP32**), com o circuito completo para o [Wokwi](https://wokwi.com).

**[Abrir a simulação no Wokwi](https://wokwi.com/projects/482869209531176961)**: dá para ver a montagem e o código sem conta. A simulação roda sem chave e não envia nada para o mapa.

## Arquivos

| Arquivo | O que é |
|---|---|
| `sketch.ino` | Programa do ESP32 (o mesmo para a placa real) |
| `diagram.json` | Circuito do Wokwi |
| `libraries.txt` | Bibliotecas usadas |
| `ens160-aht21.chip.json` / `.chip.c` | **Custom Chip** que simula o módulo ENS160 + AHT21, que o Wokwi não tem |

## Peças e ligações

| Peça real | No Wokwi | Ligação no ESP32 |
|---|---|---|
| ESP32 DevKit (WROOM-32) | ESP32 DevKitC V4 | — |
| ENS160 + AHT21 (I²C 0x53 e 0x38) | Custom Chip `ens160-aht21` | SDA 21, SCL 22, 3V3, GND |
| BMP180 (I²C 0x77) | BMP180 nativo | SDA 21, SCL 22, 3V3, GND |
| DS18B20 | DS18B20 nativo + resistor 4,7 kΩ (pull-up) | Dados no GPIO 4 |
| Bateria 3,7 V (divisor 1:1) | Potenciômetro | GPIO 34 |

O TP4056, o MT3608 e a chave liga/desliga não entram na simulação: eles cuidam só da alimentação.

O firmware pisca o GPIO 2 durante o envio. Na placa real, ele acende o LED azul da própria DevKit. Não há LED externo, porque essa peça não foi comprada.

## Como funciona

A cada ciclo o ESP32:
1. lê o AHT21, o BMP180, o DS18B20 e o ENS160;
2. calcula a **média das três temperaturas**;
3. conecta ao Wi-Fi (`Wokwi-GUEST` na simulação) e pega a **data e hora** por NTP;
4. acende o LED da placa e envia a leitura em HTTPS para a API pública (`POST /api/leituras`), conferindo o certificado do servidor. A leitura também aparece no Serial com o prefixo `DADOS:`;
5. dorme até o próximo ciclo.

## Simulação × placa real

No começo do `sketch.ino`:

| Configuração | Wokwi | Placa real |
|---|---|---|
| `WIFI_SSID` / `WIFI_SENHA` | `Wokwi-GUEST` / vazio | rede do local |
| `ESTACAO_ID` | `m01` | `m01` (**Real**) |
| `ESTACAO_CHAVE` | `COLE_A_CHAVE_AQUI` (não envia ao mapa) | chave da `m01` |
| `INTERVALO_S` | `20` | `15 * 60` |
| `USAR_DEEP_SLEEP` | `false` (o Wokwi não simula o Deep Sleep; a placa reinicia pelo watchdog) | `true` |
| `MEDIR_BATERIA` | `true` (o potenciômetro faz o papel do divisor) | `true` com o divisor de dois resistores iguais no GPIO 34; `false` sem ele |

## Testando no Wokwi

- Clique no chip **ENS160 + AHT21** durante a simulação para mexer na temperatura, na umidade, no eCO₂ e no TVOC (o índice de qualidade do ar muda junto).
- Clique no **BMP180** ou no **DS18B20** para mudar a temperatura e a pressão deles.
- Gire o **potenciômetro** para simular a bateria descarregando.

## Chave da estação

O `sketch.ino` do repositório tem `ESTACAO_CHAVE = "COLE_A_CHAVE_AQUI"`. Sem a chave, o firmware lê os sensores normalmente, mas avisa no Serial que não enviou a leitura.

- Cole a chave **só na placa**, nunca no GitHub nem no Wokwi.
- A chave vem do cadastro da estação (página "Cadastrar estação" do site ou `POST /api/estacoes`) e aparece uma vez só.
- Como o projeto do Wokwi é público, a chave colada lá ficaria visível. Por isso a simulação roda sem chave: mostra a montagem e as leituras no Serial, mas não manda nada para o mapa. O mapa do grupo tem só a `m01`, a placa real.
