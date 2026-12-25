# Gene

- Credit: "CG-CA Gene" (c) 2023 by Nagoya Institute of Technology, Moonshot R&D Goal 1 Avatar Symbiotic Society.
- License: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Show the credit above when you show the character.
- Limits: the copyright holder keeps the trademark and design rights of the character. Personal non-commercial use and academic use are free. For other commercial use, contact the copyright holder first.
- Source: [mmdagent-ex/gene](https://github.com/mmdagent-ex/gene), model version 2.3.
- Changes: a script converts the MMD model to VRM. It removes the comic effects, makes the right sleeve smaller, and puts the body in a T-pose.

## Create the VRM file

The repository does not store model files. AIRI shows Gene in the list of models only when `Gene.vrm` is in this folder.

1. Download the source repository as a ZIP file, and unpack it.
2. Run the converter with the path of the unpacked folder:

   ```sh
   pnpm -F @proj-airi/stage-ui-three build:gene ./gene-main
   ```

3. Build the app again.
