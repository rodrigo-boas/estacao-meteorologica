// Custom Chip do Wokwi: módulo ENS160 + AHT21 (os dois sensores na mesma placa, no mesmo I2C).
//
// O Wokwi não tem esses sensores, então este chip imita o protocolo I2C de cada um:
//   - AHT21  no endereço 0x38: temperatura e umidade
//   - ENS160 no endereço 0x53: índice de qualidade do ar (AQI 1-5), eCO2 e TVOC
// Os valores vêm dos controles deslizantes do chip na simulação (clique no chip).
//
// Só o necessário para o firmware funcionar foi implementado; o firmware é o mesmo da placa real.

#include "wokwi-api.h"
#include <stdint.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define AHT_ADDR 0x38
#define ENS_ADDR 0x53

// Registradores do ENS160 usados pelo firmware
#define ENS_PART_ID     0x00 // 2 bytes, 0x0160
#define ENS_OPMODE      0x10 // 0x00 deep sleep, 0x01 idle, 0x02 standard
#define ENS_TEMP_IN     0x13 // 2 bytes: (T + 273,15) * 64
#define ENS_RH_IN       0x15 // 2 bytes: RH * 512
#define ENS_STATUS      0x20
#define ENS_DATA_AQI    0x21
#define ENS_DATA_TVOC   0x22 // 2 bytes
#define ENS_DATA_ECO2   0x24 // 2 bytes
#define ENS_DATA_T      0x30 // 2 bytes
#define ENS_DATA_RH     0x32 // 2 bytes

typedef struct {
  // Controles
  uint32_t attr_temp, attr_hum, attr_eco2, attr_tvoc;

  // Endereço da transação I2C atual
  uint32_t current;

  // AHT21
  uint8_t aht_cmd[3];
  int aht_cmd_len;
  uint8_t aht_out[7];
  int aht_out_len;
  int aht_read_idx;

  // ENS160
  uint8_t ens_regs[256];
  uint8_t ens_ptr;
  int ens_write_count;
} chip_state_t;

/* ---------------- Utilidades ---------------- */

static uint8_t crc8_aht(const uint8_t *data, int len) {
  uint8_t crc = 0xFF;
  for (int i = 0; i < len; i++) {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) crc = (crc & 0x80) ? (uint8_t)((crc << 1) ^ 0x31) : (uint8_t)(crc << 1);
  }
  return crc;
}

static void put16(uint8_t *regs, uint8_t reg, uint32_t value) {
  regs[reg] = value & 0xFF;
  regs[(uint8_t)(reg + 1)] = (value >> 8) & 0xFF;
}

// Mesma regra da escala UBA usada pelo ENS160 (pior entre eCO2 e TVOC).
static uint8_t aqi_from(float eco2, float tvoc) {
  uint8_t a = eco2 < 600 ? 1 : eco2 < 800 ? 2 : eco2 < 1000 ? 3 : eco2 < 1500 ? 4 : 5;
  uint8_t b = tvoc < 65 ? 1 : tvoc < 220 ? 2 : tvoc < 660 ? 3 : tvoc < 2200 ? 4 : 5;
  return a > b ? a : b;
}

/* ---------------- AHT21 (0x38) ---------------- */

static void aht_measure(chip_state_t *s) {
  float t = attr_read_float(s->attr_temp);
  float rh = attr_read_float(s->attr_hum);
  if (rh < 0) rh = 0;
  if (rh > 100) rh = 100;
  uint32_t raw_h = (uint32_t)(rh / 100.0f * 1048576.0f);
  uint32_t raw_t = (uint32_t)((t + 50.0f) / 200.0f * 1048576.0f);
  if (raw_h > 0xFFFFF) raw_h = 0xFFFFF;
  if (raw_t > 0xFFFFF) raw_t = 0xFFFFF;

  s->aht_out[0] = 0x18; // pronto (bit 7 = 0) e calibrado (bit 3 = 1)
  s->aht_out[1] = (raw_h >> 12) & 0xFF;
  s->aht_out[2] = (raw_h >> 4) & 0xFF;
  s->aht_out[3] = ((raw_h & 0x0F) << 4) | ((raw_t >> 16) & 0x0F);
  s->aht_out[4] = (raw_t >> 8) & 0xFF;
  s->aht_out[5] = raw_t & 0xFF;
  s->aht_out[6] = crc8_aht(s->aht_out, 6);
  s->aht_out_len = 7;
}

static bool aht_connect(void *user_data, uint32_t address, bool read) {
  chip_state_t *s = user_data;
  if (read) s->aht_read_idx = 0;
  else s->aht_cmd_len = 0;
  return true;
}

static uint8_t aht_read(void *user_data) {
  chip_state_t *s = user_data;
  // Sem medição pedida, só o byte de status (calibrado, pronto).
  if (s->aht_out_len == 0) return 0x18;
  uint8_t v = s->aht_read_idx < s->aht_out_len ? s->aht_out[s->aht_read_idx] : 0xFF;
  s->aht_read_idx++;
  return v;
}

static bool aht_write(void *user_data, uint8_t data) {
  chip_state_t *s = user_data;
  if (s->aht_cmd_len < 3) s->aht_cmd[s->aht_cmd_len++] = data;
  if (s->aht_cmd_len == 1 && data == 0xBA) s->aht_out_len = 0; // soft reset
  if (s->aht_cmd_len == 1 && data == 0xAC) aht_measure(s);    // iniciar medição (fica pronta na hora)
  return true;
}

/* ---------------- ENS160 (0x53) ---------------- */

static void ens_refresh(chip_state_t *s) {
  uint8_t *r = s->ens_regs;
  float eco2 = attr_read_float(s->attr_eco2);
  float tvoc = attr_read_float(s->attr_tvoc);
  bool running = r[ENS_OPMODE] == 0x02;

  r[ENS_STATUS] = running ? (0x80 | 0x02) : 0x00; // STATAS + NEWDAT, validade 0 = normal
  r[ENS_DATA_AQI] = running ? aqi_from(eco2, tvoc) : 0;
  put16(r, ENS_DATA_TVOC, running ? (uint32_t)tvoc : 0);
  put16(r, ENS_DATA_ECO2, running ? (uint32_t)eco2 : 0);
  // DATA_T e DATA_RH devolvem a compensação que o firmware escreveu.
  r[ENS_DATA_T] = r[ENS_TEMP_IN];
  r[ENS_DATA_T + 1] = r[ENS_TEMP_IN + 1];
  r[ENS_DATA_RH] = r[ENS_RH_IN];
  r[ENS_DATA_RH + 1] = r[ENS_RH_IN + 1];
}

static bool ens_connect(void *user_data, uint32_t address, bool read) {
  chip_state_t *s = user_data;
  if (read) ens_refresh(s);
  else s->ens_write_count = 0;
  return true;
}

static uint8_t ens_read(void *user_data) {
  chip_state_t *s = user_data;
  return s->ens_regs[s->ens_ptr++];
}

static bool ens_write(void *user_data, uint8_t data) {
  chip_state_t *s = user_data;
  if (s->ens_write_count == 0) {
    s->ens_ptr = data; // primeiro byte: registrador
  } else {
    uint8_t reg = s->ens_ptr++;
    if (reg != ENS_PART_ID && reg != ENS_PART_ID + 1) s->ens_regs[reg] = data;
  }
  s->ens_write_count++;
  return true;
}

/* ---------------- Barramento: encaminha para o sensor certo ---------------- */

static bool bus_connect(void *user_data, uint32_t address, bool read) {
  chip_state_t *s = user_data;
  s->current = address;
  if (address == AHT_ADDR) return aht_connect(s, address, read);
  if (address == ENS_ADDR) return ens_connect(s, address, read);
  return false; // outro endereço (ex.: BMP180 em 0x77): não é com este chip
}

static uint8_t bus_read(void *user_data) {
  chip_state_t *s = user_data;
  if (s->current == AHT_ADDR) return aht_read(s);
  if (s->current == ENS_ADDR) return ens_read(s);
  return 0xFF;
}

static bool bus_write(void *user_data, uint8_t data) {
  chip_state_t *s = user_data;
  if (s->current == AHT_ADDR) return aht_write(s, data);
  if (s->current == ENS_ADDR) return ens_write(s, data);
  return false;
}

/* ---------------- Inicialização ---------------- */

void chip_init(void) {
  chip_state_t *s = malloc(sizeof(chip_state_t));
  memset(s, 0, sizeof(chip_state_t));

  s->attr_temp = attr_init_float("temperature", 28.0);
  s->attr_hum = attr_init_float("humidity", 60.0);
  s->attr_eco2 = attr_init_float("eco2", 650.0);
  s->attr_tvoc = attr_init_float("tvoc", 120.0);

  put16(s->ens_regs, ENS_PART_ID, 0x0160);

  // O Wokwi aceita um só dispositivo I2C por chip. Por isso o chip escuta todos os
  // endereços (address = 0) e só responde a 0x38 (AHT21) e 0x53 (ENS160).
  const i2c_config_t cfg = {
    .address = 0,
    .sda = pin_init("SDA", INPUT),
    .scl = pin_init("SCL", INPUT),
    .connect = bus_connect, .read = bus_read, .write = bus_write, .user_data = s,
  };
  i2c_init(&cfg);

  printf("ENS160 (0x53) + AHT21 (0x38) prontos\n");
}
