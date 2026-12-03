# Simulação no Wokwi

Firmware do **Módulo 01** (Queimadinha, Feira de Santana - BA) em **C++** (framework Arduino para **ESP32**), com o circuito completo para o [Wokwi](https://wokwi.com).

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
4. acende o LED da placa e envia a leitura (por enquanto no Serial, com o prefixo `DADOS:`, no mesmo formato JSON que o painel web usa);
5. dorme até o próximo ciclo.

## Simulação × placa real

No começo do `sketch.ino`:

| Configuração | Wokwi | Placa real |
|---|---|---|
| `WIFI_SSID` / `WIFI_SENHA` | `Wokwi-GUEST` / vazio | rede do local |
| `INTERVALO_S` | `20` | `15 * 60` |
| `USAR_DEEP_SLEEP` | `false` (o Wokwi não simula o Deep Sleep; a placa reinicia pelo watchdog) | `true` |

## Testando no Wokwi

- Clique no chip **ENS160 + AHT21** durante a simulação para mexer na temperatura, na umidade, no eCO₂ e no TVOC (o índice de qualidade do ar muda junto).
- Clique no **BMP180** ou no **DS18B20** para mudar a temperatura e a pressão deles.
- Gire o **potenciômetro** para simular a bateria descarregando.
