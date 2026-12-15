/*
 * Monitoramento Cidadão de Qualidade do Ar · firmware da estação (ESP32)
 * ESP32 DevKit (WROOM-32) · C++ (framework Arduino para ESP32)
 *
 * Ciclo de funcionamento:
 *   1. Acorda do Deep Sleep
 *   2. Lê AHT21 (temp/umidade), BMP180 (temp/pressão), DS18B20 (temp) e ENS160 (ar)
 *   3. Calcula a média das três temperaturas
 *   4. Conecta ao Wi-Fi, pega data/hora (NTP) e envia a leitura para a API pública
 *      (https://estacao-meteorologica-five.vercel.app/api/leituras)
 *   5. Volta ao Deep Sleep
 *
 * Ligações (iguais na placa real e no Wokwi):
 *   I2C SDA = GPIO 21, SCL = GPIO 22  -> ENS160 (0x53), AHT21 (0x38), BMP180 (0x77)
 *   DS18B20 dados = GPIO 4 (resistor de 4,7 kΩ para 3V3)
 *   Bateria = GPIO 34 via divisor de tensão 1:1 (dois resistores iguais, ex.: 100 kΩ)
 *   LED de status = GPIO 2: LED azul da própria placa (acende durante o envio), sem LED externo
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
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

// Estação cadastrada na API (POST /api/estacoes devolve o id e a chave).
// Estação do grupo: "m01", a placa real. A chave NUNCA vai para o GitHub nem para o Wokwi:
// cole-a só na placa, na hora de gravar, e deixe o valor abaixo no repositório.
// Sem a chave (como no Wokwi), o firmware lê os sensores e mostra a linha DADOS, sem enviar.
const char *ESTACAO_ID = "m01";
const char *ESTACAO_CHAVE = "COLE_A_CHAVE_AQUI";
const char *API_URL = "https://estacao-meteorologica-five.vercel.app/api/leituras";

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
// Sem o divisor ligado, o GPIO 34 fica solto e lê qualquer valor: use false e a bateria
// vai como null (o site mostra "—"). No Wokwi, o potenciômetro faz o papel do divisor.
const bool MEDIR_BATERIA = true;

const long FUSO_HORARIO_S = -3 * 3600; // Bahia: UTC-3, sem horário de verão

// Certificados raiz para conferir que o servidor é mesmo a Vercel (HTTPS de verdade,
// sem aceitar qualquer certificado): GTS Root R1 (Google, usado hoje pela Vercel)
// e ISRG Root X1 (Let's Encrypt), caso a Vercel troque de emissor.
const char *CERTIFICADOS_RAIZ = R"PEM(
-----BEGIN CERTIFICATE-----
MIIFVzCCAz+gAwIBAgINAgPlk28xsBNJiGuiFzANBgkqhkiG9w0BAQwFADBHMQsw
CQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEU
MBIGA1UEAxMLR1RTIFJvb3QgUjEwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAw
MDAwWjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZp
Y2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjEwggIiMA0GCSqGSIb3DQEBAQUA
A4ICDwAwggIKAoICAQC2EQKLHuOhd5s73L+UPreVp0A8of2C+X0yBoJx9vaMf/vo
27xqLpeXo4xL+Sv2sfnOhB2x+cWX3u+58qPpvBKJXqeqUqv4IyfLpLGcY9vXmX7w
Cl7raKb0xlpHDU0QM+NOsROjyBhsS+z8CZDfnWQpJSMHobTSPS5g4M/SCYe7zUjw
TcLCeoiKu7rPWRnWr4+wB7CeMfGCwcDfLqZtbBkOtdh+JhpFAz2weaSUKK0Pfybl
qAj+lug8aJRT7oM6iCsVlgmy4HqMLnXWnOunVmSPlk9orj2XwoSPwLxAwAtcvfaH
szVsrBhQf4TgTM2S0yDpM7xSma8ytSmzJSq0SPly4cpk9+aCEI3oncKKiPo4Zor8
Y/kB+Xj9e1x3+naH+uzfsQ55lVe0vSbv1gHR6xYKu44LtcXFilWr06zqkUspzBmk
MiVOKvFlRNACzqrOSbTqn3yDsEB750Orp2yjj32JgfpMpf/VjsPOS+C12LOORc92
wO1AK/1TD7Cn1TsNsYqiA94xrcx36m97PtbfkSIS5r762DL8EGMUUXLeXdYWk70p
aDPvOmbsB4om3xPXV2V4J95eSRQAogB/mqghtqmxlbCluQ0WEdrHbEg8QOB+DVrN
VjzRlwW5y0vtOUucxD/SVRNuJLDWcfr0wbrM7Rv1/oFB2ACYPTrIrnqYNxgFlQID
AQABo0IwQDAOBgNVHQ8BAf8EBAMCAYYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4E
FgQU5K8rJnEaK0gnhS9SZizv8IkTcT4wDQYJKoZIhvcNAQEMBQADggIBAJ+qQibb
C5u+/x6Wki4+omVKapi6Ist9wTrYggoGxval3sBOh2Z5ofmmWJyq+bXmYOfg6LEe
QkEzCzc9zolwFcq1JKjPa7XSQCGYzyI0zzvFIoTgxQ6KfF2I5DUkzps+GlQebtuy
h6f88/qBVRRiClmpIgUxPoLW7ttXNLwzldMXG+gnoot7TiYaelpkttGsN/H9oPM4
7HLwEXWdyzRSjeZ2axfG34arJ45JK3VmgRAhpuo+9K4l/3wV3s6MJT/KYnAK9y8J
ZgfIPxz88NtFMN9iiMG1D53Dn0reWVlHxYciNuaCp+0KueIHoI17eko8cdLiA6Ef
MgfdG+RCzgwARWGAtQsgWSl4vflVy2PFPEz0tv/bal8xa5meLMFrUKTX5hgUvYU/
Z6tGn6D/Qqc6f1zLXbBwHSs09dR2CQzreExZBfMzQsNhFRAbd03OIozUhfJFfbdT
6u9AWpQKXCBfTkBdYiJ23//OYb2MI3jSNwLgjt7RETeJ9r/tSQdirpLsQBqvFAnZ
0E6yove+7u7Y/9waLd64NnHi/Hm3lCXRSHNboTXns5lndcEZOitHTtNCjv0xyBZm
2tIMPNuzjsmhDYAPexZ3FL//2wmUspO8IFgV6dtxQ/PeEMMA3KgqlbbC1j+Qa3bb
bP6MvPJwNQzcmRk13NfIRmPVNnGuV/u3gm3c
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF+
0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX6U
A5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq+sW
T8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3qyH
B5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3x+UC
B5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0SHzUv
KBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0ahmbWn
OlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk3SzynTn
jh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWBfEbwrbw
qHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13hef4Y53CI
rU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIBBjAPBgNV
HRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umbbjANBgkq
hkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+ILlaS/V9lZL
ubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY+EgPbk6ZGQ
3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qkSsisRcOj/KK
NFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHIInNzktHCgKQ5
ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhdjsnvzqvHu7Ur
TkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW0wdeRlN8NwdC
jNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWhscdCb+ZAJzVc
oyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjChP4kqKOJ2qxq
4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4rF2LN9d11TPA
mRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g1SgEEzwxA57d
emyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1AnX5iItreGCc=
-----END CERTIFICATE-----
)PEM";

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
  L.batV = MEDIR_BATERIA ? analogReadMilliVolts(PINO_BATERIA) / 1000.0f * DIVISOR_BATERIA : NAN;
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
  j += "\"id\":\"" + String(ESTACAO_ID) + "\",";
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

// Envia a leitura para a API pública (POST /api/leituras, autenticado com a chave da estação).
bool enviarDados(const String &json) {
  Serial.println("DADOS:" + json);
  if (strcmp(ESTACAO_CHAVE, "COLE_A_CHAVE_AQUI") == 0) {
    Serial.println("  Envio: falta colar a chave da estação em ESTACAO_CHAVE");
    return false;
  }
  WiFiClientSecure cliente;
  cliente.setCACert(CERTIFICADOS_RAIZ);
  HTTPClient http;
  http.setTimeout(15000);
  if (!http.begin(cliente, API_URL)) {
    Serial.println("  Envio: não foi possível abrir a conexão");
    return false;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("Authorization", String("Bearer ") + ESTACAO_CHAVE);
  int codigo = http.POST(json);
  String resposta = http.getString();
  http.end();
  bool ok = codigo == 201;
  Serial.printf("  Envio para a API: %s (HTTP %d) %s\n", ok ? "OK" : "FALHOU", codigo, ok ? "" : resposta.c_str());
  return ok;
}

/* ---------------- Programa ---------------- */

const char *NOMES_AQI[] = {"-", "Excelente", "Bom", "Moderado", "Ruim", "Insalubre"};

void mostrarResumo(const Leitura &L) {
  Serial.printf("  Temperatura: AHT21 %.1f | BMP180 %.1f | DS18B20 %.1f -> média %.1f °C\n", L.tAht, L.tBmp, L.tDs, L.temp);
  Serial.printf("  Umidade: %.1f %% | Pressão: %.1f hPa\n", L.hum, L.press);
  if (L.aqi >= 0) Serial.printf("  Ar: AQI %d (%s) | eCO2 %d ppm | TVOC %d ppb\n", L.aqi, NOMES_AQI[L.aqi <= 5 ? L.aqi : 0], L.eco2, L.tvoc);
  if (isnan(L.batV)) Serial.println("  Bateria: não medida (MEDIR_BATERIA = false)");
  else Serial.printf("  Bateria: %.2f V\n", L.batV);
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
  Serial.printf("\n=== Estação %s · ciclo %lu ===\n", ESTACAO_ID, (unsigned long)ciclo);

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
  if (WiFi.status() == WL_CONNECTED) enviarDados(montarJson(L));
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
