# Changelog

## [23.0.0]

- Providers that match the entire command against its schema can now generate multi-character background commands.

- Follow background commands by label and short ID. Expand a launch to see the Bash command. Results show elapsed time and a brief failure preview; expand for the available output.

## [22.0.0]

- Background commands respect timeouts. Finished results show bounded previews, and canceled commands appear as neutral rows rather than failures ([#871](https://github.com/mrclrchtr/supi/issues/871)).

- Start background Bash commands in Pi, get completion or log match notices, and collect the output and exit status. Use `/supi-processes` to follow logs or stop one command ([#838](https://github.com/mrclrchtr/supi/issues/838)).
