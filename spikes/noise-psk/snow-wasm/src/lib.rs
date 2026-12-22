// SPDX-License-Identifier: Apache-2.0
//! Hands snow to JavaScript and adds nothing: no protocol, no framing, no retries.
use snow::{Builder, HandshakeState, TransportState};
use wasm_bindgen::prelude::*;

const TAG: usize = 16;

fn js(error: snow::Error) -> JsError {
    JsError::new(&error.to_string())
}

#[wasm_bindgen]
pub struct Handshake(HandshakeState);

#[wasm_bindgen]
impl Handshake {
    /// `ephemeral` is for test vectors only.
    #[wasm_bindgen(constructor)]
    pub fn new(name: &str, initiator: bool, psk: &[u8], prologue: &[u8], ephemeral: Option<Vec<u8>>) -> Result<Handshake, JsError> {
        let psk: &[u8; 32] = psk.try_into().map_err(|_| JsError::new("psk must be 32 bytes"))?;
        let mut builder = Builder::new(name.parse().map_err(js)?).psk(0, psk).map_err(js)?.prologue(prologue).map_err(js)?;
        if let Some(key) = &ephemeral {
            builder = builder.fixed_ephemeral_key_for_testing_only(key);
        }
        let state = if initiator { builder.build_initiator() } else { builder.build_responder() };
        Ok(Handshake(state.map_err(js)?))
    }

    pub fn write(&mut self, payload: &[u8]) -> Result<Vec<u8>, JsError> {
        let mut out = vec![0; payload.len() + 128];
        let n = self.0.write_message(payload, &mut out).map_err(js)?;
        out.truncate(n);
        Ok(out)
    }

    pub fn read(&mut self, message: &[u8]) -> Result<Vec<u8>, JsError> {
        let mut out = vec![0; message.len()];
        let n = self.0.read_message(message, &mut out).map_err(js)?;
        out.truncate(n);
        Ok(out)
    }

    pub fn into_transport(self) -> Result<Transport, JsError> {
        Ok(Transport(self.0.into_transport_mode().map_err(js)?))
    }
}

#[wasm_bindgen]
pub struct Transport(TransportState);

#[wasm_bindgen]
impl Transport {
    pub fn write(&mut self, payload: &[u8]) -> Result<Vec<u8>, JsError> {
        let mut out = vec![0; payload.len() + TAG];
        self.0.write_message(payload, &mut out).map_err(js)?;
        Ok(out)
    }

    pub fn read(&mut self, message: &[u8]) -> Result<Vec<u8>, JsError> {
        let mut out = vec![0; message.len()];
        let n = self.0.read_message(message, &mut out).map_err(js)?;
        out.truncate(n);
        Ok(out)
    }
}
