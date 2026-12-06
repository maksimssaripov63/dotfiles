return {
  {
    "neovim/nvim-lspconfig",
    opts = {
      servers = {
        clangd = {
          filetypes = { "c", "cpp", "objc", "objcpp", "cuda" },
          init_options = {
            customInlayHints = true,
          },
          settings = {
            clangd = {
              InlayHints = {
                Designators = true,
                Enabled = true,
                ParameterNames = true,
                DeducedTypes = true,
              },
            },
          },
        },
        arduino_language_server = {
          mason = false, -- используем системный пакет из pacman
          cmd = {
            "arduino-language-server",
            "-cli-config",
            vim.fn.expand("~/.arduino15/arduino-cli.yaml"),
            "-fqbn",
            "arduino:avr:uno",
            "-cli",
            "arduino-cli",
            "-clangd",
            "clangd",
          },
        },
      },
      setup = {
        clangd = function(_, opts)
          opts.filetypes = { "c", "cpp", "objc", "objcpp", "cuda" }
        end,
      },
    },
  },
}
