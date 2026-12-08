/*
 * Teste dos sensores · Monitoramento Cidadão de Qualidade do Ar
 * ESP32 DevKit (WROOM-32) · C++ (framework Arduino para ESP32)
 *
 * Programa só para conferir a montagem, antes do firmware de verdade (wokwi/sketch.ino).
 * Não usa Wi-Fi nem a chave da estação: só lê os sensores a cada 3 s e diz, no Monitor
 * Serial (115200), quem respondeu, se o valor faz sentido e o que conferir quando falha.
 *
 * Ligações (as mesmas do firmware):
 *   I2C SDA = GPIO 21, SCL = GPIO 22  -> ENS160 (0x53), AHT21 (0x38), BMP180 (0x77)
 *   DS18B20 dados = GPIO 4 (resistor de 4,7 kΩ para 3V3)
 *   Bateria = GPIO 34 via divisor 1:1 (opcional neste teste)
 *
 * Bibliotecas: Adafruit AHTX0, Adafruit BMP085 Library, OneWire, DallasTemperature.
 */

#include <Wire.h>
#include <Adafruit_AHTX0.h>
#include <Adafruit_BMP085.h>
#include <OneWire.h>
#include <DallasTemperature.h>

const int PINO_SDA = 21;
const int PINO_SCL = 22;
const int PINO_DS18B20 = 4;
const int PINO_BATERIA = 34;
const int PINO_LED = 2; // LED da própria placa: pisca a cada leitura
const float DIVISOR_BATERIA = 2.0;

const uint8_t END_AHT21 = 0x38;
const uint8_t END_ENS160 = 0x53;
const uint8_t END_BMP180 = 0x77;

Adafruit_AHTX0 aht;
Adafruit_BMP085 bmp;
OneWire oneWire(PINO_DS18B20);
DallasTemperature ds18b20(&oneWire);

bool ahtOk = false, bmpOk = false, ensOk = false;
uint32_t rodada = 0;

/* ---------- ENS160 (o mesmo driver mínimo do firmware) ---------- */

bool ens160Escrever(uint8_t reg, const uint8_t *dados, size_t n) {
  Wire.beginTransmission(END_ENS160);
  Wire.write(reg);
  Wire.write(dados, n);
  return Wire.endTransmission() == 0;
}

bool ens160Ler(uint8_t reg, uint8_t *dados, size_t n) {
  Wire.beginTransmission(END_ENS160);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(END_ENS160, (uint8_t)n) != n) return false;
  for (size_t i = 0; i < n; i++) dados[i] = Wire.read();
  return true;
}

bool ens160Iniciar() {
  uint8_t id[2];
  if (!ens160Ler(0x00, id, 2)) return false;
  uint16_t partId = id[0] | (id[1] << 8);
  if (partId != 0x0160) {
    Serial.printf("  ENS160: respondeu, mas com ID 0x%04X (esperado 0x0160)\n", partId);
    return false;
  }
  uint8_t padrao = 0x02; // OPMODE: standard (medindo)
  return ens160Escrever(0x10, &padrao, 1);
}

/* ---------- Ajudas ---------- */

bool responde(uint8_t endereco) {
  Wire.beginTransmission(endereco);
  return Wire.endTransmission() == 0;
}

const char *nomeI2C(uint8_t e) {
  switch (e) {
    case END_AHT21: return "AHT21";
    case END_ENS160: return "ENS160";
    case 0x52: return "ENS160 com o pino ADD no GND (o firmware espera 0x53)";
    case END_BMP180: return "BMP180";
    default: return "desconhecido";
  }
}

void varrerI2C() {
  Serial.print("Barramento I2C:");
  int n = 0;
  for (uint8_t e = 1; e < 127; e++) {
    if (responde(e)) {
      Serial.printf(" 0x%02X (%s)", e, nomeI2C(e));
      n++;
    }
  }
  if (n == 0) {
    Serial.print(" nada respondeu. Confira 3V3, GND, SDA no GPIO 21 e SCL no GPIO 22");
    Serial.print(" (SDA e SCL trocados é o erro mais comum).");
  }
  Serial.println();
}

// Marca o valor fora do esperado, sem chamar de defeito: pode ser só o lugar.
void faixa(float v, float min, float max, const char *dica) {
  if (v < min || v > max) Serial.printf("    ! fora do esperado (%.0f a %.0f): %s\n", min, max, dica);
}

/* ---------- Programa ---------- */

void setup() {
  Serial.begin(115200);
  delay(500);
  pinMode(PINO_LED, OUTPUT);
  Wire.begin(PINO_SDA, PINO_SCL);
  // Pull-up interno do ESP32 (~45 kΩ) no fio do DS18B20: com fio curto, deixa testar o sensor
  // mesmo sem o resistor de 4,7 kΩ. Na estação, use o resistor: o interno é fraco demais
  // para garantir a leitura sempre.
  pinMode(PINO_DS18B20, INPUT_PULLUP);
  ds18b20.begin();
  Serial.println();
  Serial.println("===== Teste dos sensores =====");
  Serial.println("Lê tudo a cada 3 s. Sem Wi-Fi e sem enviar nada.");
}

void loop() {
  rodada++;
  digitalWrite(PINO_LED, HIGH);
  Serial.printf("\n--- Leitura %lu ---\n", (unsigned long)rodada);
  varrerI2C();

  float tAht = NAN, hum = NAN, tBmp = NAN, press = NAN, tDs = NAN;

  // AHT21 (iniciado de novo até responder: dá para religar fios com o teste rodando)
  if (!ahtOk) ahtOk = aht.begin(&Wire);
  if (ahtOk) {
    sensors_event_t u, t;
    if (aht.getEvent(&u, &t)) {
      tAht = t.temperature;
      hum = u.relative_humidity;
      Serial.printf("AHT21   OK   %.1f °C · umidade %.0f %%\n", tAht, hum);
      faixa(tAht, 5, 50, "confira se a placa não está perto do ESP32 ou de outra fonte de calor");
      faixa(hum, 5, 100, "umidade estranha");
    } else {
      ahtOk = false;
      Serial.println("AHT21   FALHOU ao ler (parou de responder)");
    }
  } else {
    Serial.println("AHT21   FALHOU: não respondeu no 0x38. Confira a placa ENS160+AHT21 (3V3, GND, SDA, SCL)");
  }

  // BMP180
  if (!bmpOk) bmpOk = bmp.begin(BMP085_ULTRAHIGHRES, &Wire);
  if (bmpOk) {
    tBmp = bmp.readTemperature();
    press = bmp.readPressure() / 100.0f;
    Serial.printf("BMP180  OK   %.1f °C · pressão %.1f hPa\n", tBmp, press);
    faixa(tBmp, 5, 50, "temperatura estranha");
    // Feira de Santana fica a ~230 m: a pressão costuma ficar entre 980 e 995 hPa.
    faixa(press, 900, 1050, "pressão impossível: talvez não seja um BMP180 (confira o nome no módulo)");
  } else {
    Serial.println("BMP180  FALHOU: não respondeu no 0x77. Confira o módulo (o nome escrito nele deve ser GY-68 ou BMP180)");
  }

  // DS18B20
  ds18b20.begin(); // procura de novo: o sensor pode ter sido ligado depois
  ds18b20.requestTemperatures();
  float t = ds18b20.getTempCByIndex(0);
  if (t == DEVICE_DISCONNECTED_C) {
    Serial.println("DS18B20 FALHOU: não encontrado. Confira o fio amarelo no GPIO 4 e o resistor de 4,7 kΩ entre ele e o 3V3");
  } else if (t == 85.0f) {
    Serial.println("DS18B20 FALHOU: leu 85 °C, o valor de quando ele reinicia. Confira o fio vermelho no 3V3 e o preto no GND");
  } else {
    tDs = t;
    Serial.printf("DS18B20 OK   %.1f °C\n", tDs);
    faixa(tDs, 0, 60, "temperatura estranha");
  }

  // Média e comparação das três temperaturas
  float soma = 0, menor = 1000, maior = -1000;
  int n = 0;
  for (float v : {tAht, tBmp, tDs}) {
    if (!isnan(v)) { soma += v; n++; menor = min(menor, v); maior = max(maior, v); }
  }
  if (n > 0) {
    Serial.printf("Média   %.1f °C (%d de 3 sensores)", soma / n, n);
    if (n > 1 && maior - menor > 3) Serial.printf(" · ! diferença de %.1f °C entre eles: algum está perto de calor?", maior - menor);
    Serial.println();
  }

  // ENS160
  if (!ensOk) ensOk = ens160Iniciar();
  if (ensOk) {
    if (!isnan(tAht) && !isnan(hum)) { // compensação com a temperatura e a umidade do AHT21
      uint16_t ct = (uint16_t)((tAht + 273.15f) * 64.0f);
      uint16_t ch = (uint16_t)(hum * 512.0f);
      uint8_t comp[4] = {(uint8_t)(ct & 0xFF), (uint8_t)(ct >> 8), (uint8_t)(ch & 0xFF), (uint8_t)(ch >> 8)};
      ens160Escrever(0x13, comp, 4);
    }
    uint8_t status = 0, d[5];
    if (ens160Ler(0x20, &status, 1) && ens160Ler(0x21, d, 5)) {
      const char *validade[] = {"normal", "aquecendo (leva uns 3 min)", "primeira partida (leva até 1 h)", "inválido"};
      Serial.printf("ENS160  OK   índice do ar %d · eCO2 %d ppm · TVOC %d ppb · %s\n",
                    d[0] & 0x07, d[1] | (d[2] << 8), d[3] | (d[4] << 8), validade[(status >> 2) & 0x03]);
    } else {
      ensOk = false;
      Serial.println("ENS160  FALHOU ao ler (parou de responder)");
    }
  } else {
    Serial.println("ENS160  FALHOU: não respondeu no 0x53. Confira a placa ENS160+AHT21 e deixe ADD e CS soltos");
  }

  // Bateria (opcional: só se o divisor já estiver ligado)
  float bat = analogReadMilliVolts(PINO_BATERIA) / 1000.0f * DIVISOR_BATERIA;
  if (bat < 0.5f) Serial.println("Bateria divisor não ligado no GPIO 34 (normal neste teste)");
  else Serial.printf("Bateria %.2f V%s\n", bat, bat > 4.3f || bat < 2.8f ? " · ! fora de 2,8 a 4,3 V (sem o divisor ligado, o pino solto lê qualquer valor: ignore)" : "");

  digitalWrite(PINO_LED, LOW);
  delay(3000);
}
