/*
 * Monitoramento Cidadão de Qualidade do Ar · Módulo 01 (Queimadinha, Feira de Santana - BA)
 * ESP32 DevKit (WROOM-32) · C++ (framework Arduino para ESP32)
 *
 * Ciclo de funcionamento:
 *   1. Acorda do Deep Sleep
 *   2. Lê AHT21 (temp/umidade), BMP180 (temp/pressão), DS18B20 (temp) e ENS160 (ar)
 *   3. Calcula a média das três temperaturas
 *   4. Conecta ao Wi-Fi, pega data/hora (NTP) e envia a leitura
 *   5. Volta ao Deep Sleep
 *
 * Ligações (iguais na placa real e no Wokwi):
 *   I2C SDA = GPIO 21, SCL = GPIO 22  -> ENS160 (0x53), AHT21 (0x38), BMP180 (0x77)
 *   DS18B20 dados = GPIO 4 (resistor de 4,7 kΩ para 3V3)
 *   Bateria = GPIO 34 via divisor de tensão 1:1 (dois resistores iguais, ex.: 100 kΩ)
 *   LED de status = GPIO 2: LED azul da própria placa (acende durante o envio), sem LED externo
 */

#include <WiFi.h>
#include <Wire.h>
#include <time.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <Adafruit_AHTX0.h>
#include <Adafruit_BMP085.h>
#include "esp_sleep.h"

/* ---------------- Configuração ---------------- */

const char *WIFI_SSID = "Wokwi-GUEST"; // na placa real: nome da rede
const char *WIFI_SENHA = "";           // na placa real: senha da rede
const char *MODULO_ID = "m01";

// Intervalo entre leituras. Na simulação é curto para ver vários ciclos;
// na placa real use 15 * 60 (15 minutos).
const uint32_t INTERVALO_S = 20;

// O Wokwi ainda não simula o Deep Sleep do ESP32 (a placa reinicia pelo watchdog).
// No simulador: false (espera com delay). Na placa real: true (Deep Sleep de verdade).
const bool USAR_DEEP_SLEEP = false;

const int PINO_SDA = 21;
const int PINO_SCL = 22;
const int PINO_DS18B20 = 4;
const int PINO_BATERIA = 34;
const int PINO_LED = 2; // LED da própria placa DevKit
const float DIVISOR_BATERIA = 2.0; // divisor 1:1 -> tensão real = medida x 2

const long FUSO_HORARIO_S = -3 * 3600; // Bahia: UTC-3, sem horário de verão

/* ---------------- Estado mantido durante o Deep Sleep ---------------- */

RTC_DATA_ATTR uint32_t ciclo = 0;

/* ---------------- Sensores ---------------- */

Adafruit_AHTX0 aht;
Adafruit_BMP085 bmp;
OneWire oneWire(PINO_DS18B20);
DallasTemperature ds18b20(&oneWire);

struct Leitura {
  float tAht = NAN, tBmp = NAN, tDs = NAN, temp = NAN;
  float hum = NAN, press = NAN;
  int aqi = -1, eco2 = -1, tvoc = -1, ensValidade = -1;
  float batV = NAN;
  int rssi = 0;
  char dataHora[32] = "";
};

/* ---------------- ENS160 (driver mínimo via I2C) ---------------- */

const uint8_t ENS160_ADDR = 0x53;

bool ens160Escrever(uint8_t reg, const uint8_t *dados, size_t n) {
  Wire.beginTransmission(ENS160_ADDR);
  Wire.write(reg);
  Wire.write(dados, n);
  return Wire.endTransmission() == 0;
}

bool ens160Ler(uint8_t reg, uint8_t *dados, size_t n) {
  Wire.beginTransmission(ENS160_ADDR);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(ENS160_ADDR, (uint8_t)n) != n) return false;
  for (size_t i = 0; i < n; i++) dados[i] = Wire.read();
  return true;
}

bool ens160Iniciar() {
  uint8_t id[2];
  if (!ens160Ler(0x00, id, 2)) return false;
  uint16_t partId = id[0] | (id[1] << 8);
  if (partId != 0x0160) {
    Serial.printf("  ENS160: ID inesperado 0x%04X\n", partId);
    return false;
  }
  uint8_t padrao = 0x02; // OPMODE: standard (medindo)
  return ens160Escrever(0x10, &padrao, 1);
}

// Envia temperatura/umidade para compensação e lê AQI, TVOC e eCO2.
bool ens160Medir(float temp, float hum, Leitura &L) {
  if (!isnan(temp) && !isnan(hum)) {
    uint16_t t = (uint16_t)((temp + 273.15f) * 64.0f);
    uint16_t h = (uint16_t)(hum * 512.0f);
    uint8_t comp[4] = {(uint8_t)(t & 0xFF), (uint8_t)(t >> 8), (uint8_t)(h & 0xFF), (uint8_t)(h >> 8)};
    ens160Escrever(0x13, comp, 4);
  }

  // Espera um dado novo (bit NEWDAT) por até 2 s.
  uint8_t status = 0;
  for (int i = 0; i < 20; i++) {
    if (ens160Ler(0x20, &status, 1) && (status & 0x02)) break;
    delay(100);
  }

  uint8_t d[5];
  if (!ens160Ler(0x21, d, 5)) return false;
  L.aqi = d[0] & 0x07;
  L.tvoc = d[1] | (d[2] << 8);
  L.eco2 = d[3] | (d[4] << 8);
  L.ensValidade = (status >> 2) & 0x03; // 0 normal, 1 aquecendo, 2 primeira partida, 3 inválido
  return true;
}

/* ---------------- Leitura de tudo ---------------- */

void lerSensores(Leitura &L) {
  Wire.begin(PINO_SDA, PINO_SCL);

  // AHT21: temperatura e umidade
  if (aht.begin(&Wire)) {
    sensors_event_t umidade, temperatura;
    aht.getEvent(&umidade, &temperatura);
    L.tAht = temperatura.temperature;
    L.hum = umidade.relative_humidity;
  } else {
    Serial.println("  AHT21 não encontrado");
  }

  // BMP180: temperatura e pressão
  if (bmp.begin(BMP085_ULTRAHIGHRES, &Wire)) {
    L.tBmp = bmp.readTemperature();
    L.press = bmp.readPressure() / 100.0f; // Pa -> hPa
  } else {
    Serial.println("  BMP180 não encontrado");
  }

  // DS18B20: temperatura externa
  ds18b20.begin();
  ds18b20.requestTemperatures();
  float t = ds18b20.getTempCByIndex(0);
  if (t != DEVICE_DISCONNECTED_C) L.tDs = t;
  else Serial.println("  DS18B20 não encontrado");

  // Média só com os sensores que responderam
  float soma = 0;
  int n = 0;
  for (float v : {L.tAht, L.tBmp, L.tDs}) {
    if (!isnan(v)) { soma += v; n++; }
  }
  if (n > 0) L.temp = soma / n;

  // ENS160: qualidade do ar (compensado com a média de temperatura e a umidade do AHT21)
  if (!ens160Iniciar() || !ens160Medir(L.temp, L.hum, L)) Serial.println("  ENS160 não encontrado");

  // Bateria
  L.batV = analogReadMilliVolts(PINO_BATERIA) / 1000.0f * DIVISOR_BATERIA;
}

/* ---------------- Rede ---------------- */

bool conectarWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_SENHA);
  unsigned long inicio = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - inicio < 15000) delay(200);
  return WiFi.status() == WL_CONNECTED;
}

void pegarDataHora(Leitura &L) {
  configTime(FUSO_HORARIO_S, 0, "pool.ntp.org", "a.st1.ntp.br");
  struct tm agora;
  if (getLocalTime(&agora, 8000)) strftime(L.dataHora, sizeof(L.dataHora), "%Y-%m-%dT%H:%M:%S-03:00", &agora);
}

// Mesmo formato que o painel web usa (web/js/mock-data.js).
String montarJson(const Leitura &L) {
  auto num = [](float v, int casas) { return isnan(v) ? String("null") : String(v, casas); };
  auto inteiro = [](int v) { return v < 0 ? String("null") : String(v); };
  String j = "{";
  j += "\"id\":\"" + String(MODULO_ID) + "\",";
  j += "\"t\":" + (strlen(L.dataHora) ? "\"" + String(L.dataHora) + "\"" : String("null")) + ",";
  j += "\"tAht\":" + num(L.tAht, 1) + ",";
  j += "\"tBmp\":" + num(L.tBmp, 1) + ",";
  j += "\"tDs\":" + num(L.tDs, 1) + ",";
  j += "\"temp\":" + num(L.temp, 1) + ",";
  j += "\"hum\":" + num(L.hum, 1) + ",";
  j += "\"press\":" + num(L.press, 1) + ",";
  j += "\"aqi\":" + inteiro(L.aqi) + ",";
  j += "\"eco2\":" + inteiro(L.eco2) + ",";
  j += "\"tvoc\":" + inteiro(L.tvoc) + ",";
  j += "\"ensValidade\":" + inteiro(L.ensValidade) + ",";
  j += "\"batV\":" + num(L.batV, 2) + ",";
  j += "\"rssi\":" + String(L.rssi) + ",";
  j += "\"ciclo\":" + String(ciclo);
  j += "}";
  return j;
}

// Por enquanto só mostra no Serial. Quando a nuvem existir, aqui entra o envio HTTP.
bool enviarDados(const String &json) {
  Serial.println("DADOS:" + json);
  return true;
}

/* ---------------- Programa ---------------- */

const char *NOMES_AQI[] = {"-", "Excelente", "Bom", "Moderado", "Ruim", "Insalubre"};

void mostrarResumo(const Leitura &L) {
  Serial.printf("  Temperatura: AHT21 %.1f | BMP180 %.1f | DS18B20 %.1f -> média %.1f °C\n", L.tAht, L.tBmp, L.tDs, L.temp);
  Serial.printf("  Umidade: %.1f %% | Pressão: %.1f hPa\n", L.hum, L.press);
  if (L.aqi >= 0) Serial.printf("  Ar: AQI %d (%s) | eCO2 %d ppm | TVOC %d ppb\n", L.aqi, NOMES_AQI[L.aqi <= 5 ? L.aqi : 0], L.eco2, L.tvoc);
  Serial.printf("  Bateria: %.2f V\n", L.batV);
}

void dormir() {
  WiFi.disconnect(true);
  WiFi.mode(WIFI_OFF);
  if (USAR_DEEP_SLEEP) {
    Serial.printf("Deep Sleep por %lu s...\n\n", (unsigned long)INTERVALO_S);
    Serial.flush();
    esp_sleep_enable_timer_wakeup((uint64_t)INTERVALO_S * 1000000ULL);
    esp_deep_sleep_start(); // reinicia o programa do zero ao acordar
  }
  Serial.printf("Esperando %lu s (simulação do Deep Sleep)...\n\n", (unsigned long)INTERVALO_S);
  delay(INTERVALO_S * 1000UL);
}

// Um ciclo completo: medir, enviar e dormir.
void executarCiclo() {
  ciclo++;
  Serial.printf("\n=== Módulo %s · ciclo %lu ===\n", MODULO_ID, (unsigned long)ciclo);

  Leitura L;
  lerSensores(L);
  mostrarResumo(L);

  digitalWrite(PINO_LED, HIGH); // LED de status: transmitindo
  if (conectarWiFi()) {
    L.rssi = WiFi.RSSI();
    pegarDataHora(L);
    Serial.printf("  Wi-Fi conectado (%d dBm) · %s\n", L.rssi, strlen(L.dataHora) ? L.dataHora : "sem horário");
  } else {
    Serial.println("  Wi-Fi indisponível: leitura não enviada");
  }
  enviarDados(montarJson(L));
  digitalWrite(PINO_LED, LOW);

  dormir();
}

void setup() {
  Serial.begin(115200);
  pinMode(PINO_LED, OUTPUT);
  digitalWrite(PINO_LED, LOW);
}

void loop() {
  // Com Deep Sleep, só roda um ciclo: ao acordar, o ESP32 começa de novo no setup().
  executarCiclo();
}
